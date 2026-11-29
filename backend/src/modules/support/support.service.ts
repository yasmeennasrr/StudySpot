import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, type Repository } from 'typeorm';
import { AdapterUnavailableError, AppError } from '../../common/errors/app-error';
import { ErrorCode } from '../../common/errors/error-codes';
import {
  CLOCK,
  EMAIL,
  type AuthUser,
  type IClock,
  type IEmail,
  type ISupport,
  type NewSupportTicket,
  type SupportListFilter,
  type SupportThreadView,
  type SupportTicketDetail,
  type SupportTicketRow,
} from '../../contracts';
import { SupportMessageEntity, SupportTicketEntity, UserEntity } from '../../db/entities';
import {
  confirmationEmail,
  generateReference,
  hashSupportToken,
  isLinkUsable,
  MAX_UNRESOLVED_PER_REPLY_EMAIL,
  newSupportToken,
  supportLink,
} from './support.rules';

const INVALID_LINK = "This link isn't valid. Send a new request from the StudySpot app.";
const TOO_MANY_OPEN =
  'You already have open requests. Reply to one of those from the link we e-mailed you.';
/** How many times a clash on the reference is retried with a new one. */
const REFERENCE_ATTEMPTS = 5;
const REFERENCE_CONSTRAINT = 'uq_support_tickets_reference';

/** PostgreSQL unique violation on the reference (and only on the reference). */
function isReferenceClash(err: unknown): boolean {
  if (!(err instanceof QueryFailedError)) return false;
  const driver = err.driverError as { code?: string; constraint?: string } | undefined;
  return driver?.code === '23505' && driver.constraint === REFERENCE_CONSTRAINT;
}

const normalizeEmail = (value: string) => value.trim().toLowerCase();

/**
 * Support tickets (design 2026-11-29). Provides ISupport. Public flow: a request from
 * anyone, then a private page behind a secret link. The answers never reveal whether an
 * e-mail has a StudySpot account. Only the SHA-256 of the link token is stored, and
 * message text never goes into a log.
 * The staff methods come with the Staff Console in the next task.
 */
@Injectable()
export class SupportService implements ISupport {
  private readonly logger = new Logger('Support');
  private readonly publicBaseUrl: string;
  private readonly production: boolean;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @InjectRepository(SupportTicketEntity)
    private readonly tickets: Repository<SupportTicketEntity>,
    @InjectRepository(SupportMessageEntity)
    private readonly messages: Repository<SupportMessageEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @Inject(EMAIL) private readonly email: IEmail,
    @Inject(CLOCK) private readonly clock: IClock,
    env: ConfigService,
  ) {
    this.publicBaseUrl = String(env.get('PUBLIC_BASE_URL', 'http://localhost:3000'));
    this.production = env.get('NODE_ENV') === 'production';
  }

  // ================================================================ public flow

  async createTicket(input: NewSupportTicket, signedIn?: AuthUser): Promise<{ reference: string }> {
    const replyEmail = normalizeEmail(input.replyEmail);
    const message = input.message.trim();
    const accountEmail = signedIn
      ? normalizeEmail(signedIn.email)
      : normalizeEmail(input.accountEmail);

    // The lookup runs only when signed out, but never changes what the caller is told.
    let userId: string | null = signedIn?.id ?? null;
    if (!signedIn) {
      const match = await this.users
        .createQueryBuilder('u')
        .select('u.id', 'id')
        .where('lower(u.email) = :accountEmail', { accountEmail })
        .getRawOne<{ id: string }>();
      userId = match?.id ?? null;
    }

    for (let attempt = 1; attempt <= REFERENCE_ATTEMPTS; attempt += 1) {
      const token = newSupportToken();
      const reference = generateReference();
      try {
        await this.db.transaction(async (manager) => {
          // One request per reply address at a time, so two at once cannot both pass the cap.
          // The whole transaction reruns on a reference clash, so the lock and count rerun too.
          // The cap looks only at the requester's own reply address: it says nothing about accounts.
          await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [replyEmail]);
          const unresolved = await manager
            .createQueryBuilder(SupportTicketEntity, 't')
            .where('t.reply_email = :replyEmail', { replyEmail })
            .andWhere("t.status <> 'closed'")
            .getCount();
          if (unresolved >= MAX_UNRESOLVED_PER_REPLY_EMAIL) {
            throw new AppError(ErrorCode.RATE_LIMITED, TOO_MANY_OPEN);
          }
          // One time source (the clock) for every timestamp, so a fake clock stays consistent.
          const now = this.clock.now();
          const ticket = await manager.save(
            manager.create(SupportTicketEntity, {
              reference,
              topic: input.topic,
              accountEmail,
              userId,
              replyEmail,
              status: 'open',
              accessTokenHash: hashSupportToken(token),
              sentSignedIn: signedIn !== undefined,
              closedAt: null,
              lastEmailError: null,
              lastMessageAt: now,
              createdAt: now,
              updatedAt: now,
            }),
          );
          await manager.save(
            manager.create(SupportMessageEntity, {
              ticketId: ticket.id,
              author: 'requester',
              staffUserId: null,
              body: message,
              createdAt: now,
            }),
          );
        });
      } catch (err) {
        if (isReferenceClash(err) && attempt < REFERENCE_ATTEMPTS) continue;
        throw err;
      }
      await this.sendConfirmation(reference, replyEmail, message, token);
      return { reference };
    }
    throw AppError.unavailable('We could not save your request. Please try again in a moment.');
  }

  async getThread(token: string): Promise<SupportThreadView> {
    const ticket = await this.findUsable(token);
    return this.view(ticket, await this.loadMessages(ticket.id));
  }

  async addRequesterMessage(token: string, message: string): Promise<SupportThreadView> {
    const body = message.trim();
    if (body.length === 0) throw AppError.invalidInput('message must not be empty');
    const found = await this.findUsable(token);

    return this.db.transaction(async (manager) => {
      // Lock the row so a reply and a staff action on the same ticket cannot interleave.
      const ticket = await manager.findOne(SupportTicketEntity, {
        where: { id: found.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!ticket || !isLinkUsable(ticket, this.clock.now())) {
        throw AppError.notFound(INVALID_LINK);
      }
      // One time source (the clock) for the message and the ticket.
      const now = this.clock.now();
      await manager.save(
        manager.create(SupportMessageEntity, {
          ticketId: ticket.id,
          author: 'requester',
          staffUserId: null,
          body,
          createdAt: now,
        }),
      );
      await manager.update(SupportTicketEntity, ticket.id, {
        status: 'open',
        closedAt: null,
        lastMessageAt: now,
      });
      const updated = await manager.findOneByOrFail(SupportTicketEntity, { id: ticket.id });
      const rows = await manager.find(SupportMessageEntity, {
        where: { ticketId: ticket.id },
        order: { createdAt: 'ASC' },
      });
      return this.view(updated, rows);
    });
  }

  // ================================================================ staff (next task)

  listTickets(_filter: SupportListFilter): Promise<SupportTicketRow[]> {
    return Promise.reject(this.staffNotReady());
  }
  getTicket(_id: string): Promise<SupportTicketDetail> {
    return Promise.reject(this.staffNotReady());
  }
  reply(
    _staffUserId: string,
    _id: string,
    _message: string,
    _close: boolean,
  ): Promise<SupportTicketDetail> {
    return Promise.reject(this.staffNotReady());
  }
  close(_staffUserId: string, _id: string): Promise<SupportTicketDetail> {
    return Promise.reject(this.staffNotReady());
  }
  reopen(_staffUserId: string, _id: string): Promise<SupportTicketDetail> {
    return Promise.reject(this.staffNotReady());
  }
  resendEmail(_staffUserId: string, _id: string): Promise<SupportTicketDetail> {
    return Promise.reject(this.staffNotReady());
  }

  // ================================================================ helpers

  private staffNotReady(): AppError {
    return AppError.notImplemented('Support for staff', 'the Staff Console task');
  }

  /** The ticket behind a link token, or NOT_FOUND for an unknown token or an expired link. */
  private async findUsable(token: string): Promise<SupportTicketEntity> {
    const ticket = await this.tickets.findOneBy({ accessTokenHash: hashSupportToken(token) });
    if (!ticket || !isLinkUsable(ticket, this.clock.now())) {
      throw AppError.notFound(INVALID_LINK);
    }
    return ticket;
  }

  private loadMessages(ticketId: string): Promise<SupportMessageEntity[]> {
    return this.messages.find({ where: { ticketId }, order: { createdAt: 'ASC' } });
  }

  /** What the requester may see: no e-mail addresses, no staff names, no account data. */
  private view(ticket: SupportTicketEntity, rows: SupportMessageEntity[]): SupportThreadView {
    return {
      reference: ticket.reference,
      topic: ticket.topic,
      status: ticket.status,
      createdAt: ticket.createdAt.toISOString(),
      messages: rows.map((m) => ({
        author: m.author,
        body: m.body,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  }

  /** Sends the confirmation. A failure is recorded on the ticket and never thrown. */
  private async sendConfirmation(
    reference: string,
    to: string,
    message: string,
    token: string,
  ): Promise<void> {
    const link = supportLink(this.publicBaseUrl, token);
    if (!this.production) {
      // Development only: the fake e-mail adapter logs just the subject, so show the link here.
      this.logger.debug({ reference, link }, 'Support link');
    }
    let error: string | null = null;
    try {
      await this.email.send(confirmationEmail({ to, reference, message, link }));
    } catch (err) {
      // The ticket is already saved: whatever goes wrong here, the caller still gets the reference.
      const reason = err instanceof AdapterUnavailableError ? err.reason : 'unexpected error';
      error = `E-mail could not be sent (${reason})`.slice(0, 255);
      this.logger.warn({ reference, reason }, 'Support e-mail not sent');
    }
    try {
      await this.tickets.update({ reference }, { lastEmailError: error });
    } catch {
      this.logger.warn({ reference }, 'Support e-mail result could not be recorded');
    }
  }
}
