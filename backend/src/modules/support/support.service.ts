import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, type EntityManager, type Repository } from 'typeorm';
import { AdapterUnavailableError, AppError } from '../../common/errors/app-error';
import { ErrorCode } from '../../common/errors/error-codes';
import { DomainEvent, type StaffActionEvent } from '../../common/events/domain-events';
import {
  CLOCK,
  EMAIL,
  type AuthUser,
  type EmailMessage,
  type IClock,
  type IEmail,
  type ISupport,
  type NewSupportTicket,
  type SupportAuthor,
  type SupportListFilter,
  type SupportStatus,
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
  replyEmail,
  STAFF_MESSAGE_MAX,
  supportLink,
} from './support.rules';

const INVALID_LINK = "This link isn't valid. Send a new request from the StudySpot app.";
const TOO_MANY_OPEN =
  'You already have open requests. Reply to one of those from the link we e-mailed you.';
/** How many times a clash on the reference is retried with a new one. */
const REFERENCE_ATTEMPTS = 5;
const TICKET_MISSING = 'This request was not found.';
/** Most tickets one list returns (and the default). */
const STAFF_LIST_LIMIT = 200;
const RESEND_EXPIRED =
  'This request was closed more than 30 days ago. Reopen it or send a reply to give the student a working link.';
const LINK_NOT_SAVED = 'E-mail sent but the link could not be saved; resend it';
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
 * Staff methods: list, read, reply, close, reopen, resend. Every e-mail after creation carries a
 * fresh token (only hashes are stored), so the link in the newest e-mail is the one that works.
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
    private readonly events: EventEmitter2,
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
    // Account e-mails are stored lower-cased (register, staff:create and the admin form all
    // normalise them, and sign-in matches them exactly), so a plain match can use the index.
    let userId: string | null = signedIn?.id ?? null;
    if (!signedIn) {
      const match = await this.users.findOne({
        where: { email: accountEmail },
        select: { id: true },
      });
      userId = match?.id ?? null;
    }

    for (let attempt = 1; attempt <= REFERENCE_ATTEMPTS; attempt += 1) {
      const token = newSupportToken();
      const reference = generateReference();
      let ticketId: string;
      try {
        ticketId = await this.db.transaction(async (manager) => {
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
          return ticket.id;
        });
      } catch (err) {
        if (isReferenceClash(err) && attempt < REFERENCE_ATTEMPTS) continue;
        throw err;
      }
      await this.sendConfirmation({ id: ticketId, reference }, replyEmail, token);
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
      // The token hash is part of the lookup: a link revoked since findUsable cannot post.
      const ticket = await manager.findOne(SupportTicketEntity, {
        where: { id: found.id, accessTokenHash: hashSupportToken(token) },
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
        order: { createdAt: 'ASC', id: 'ASC' },
      });
      return this.view(updated, rows);
    });
  }

  // ================================================================ staff

  async listTickets(filter: SupportListFilter): Promise<SupportTicketRow[]> {
    const status = filter.status ?? 'unresolved';
    const limit = Math.min(
      Math.max(Math.trunc(filter.limit ?? STAFF_LIST_LIMIT), 1),
      STAFF_LIST_LIMIT,
    );
    const where: string[] = [];
    const params: unknown[] = [];
    if (status === 'unresolved') where.push("t.status <> 'closed'");
    else if (status !== 'all') {
      params.push(status);
      where.push(`t.status = $${params.length}::support_status`);
    }
    if (filter.topic) {
      params.push(filter.topic);
      where.push(`t.topic = $${params.length}::support_topic`);
    }
    const q = filter.q?.trim();
    if (q) {
      // LIKE wildcards in the search text are literal characters.
      params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
      const p = `$${params.length}`;
      where.push(
        `(t.reference ILIKE ${p} OR t.account_email ILIKE ${p} OR t.reply_email ILIKE ${p})`,
      );
    }
    params.push(limit);
    const rows: Record<string, unknown>[] = await this.db.query(
      `SELECT t.id, t.reference, t.topic, t.status, t.account_email, t.reply_email,
              t.last_message_at, t.last_email_error,
              (SELECT count(*)::int FROM support_messages m WHERE m.ticket_id = t.id) AS message_count,
              (SELECT m.author FROM support_messages m WHERE m.ticket_id = t.id
                ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_author
         FROM support_tickets t
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'answered' THEN 1 ELSE 2 END,
                 t.last_message_at DESC, t.id
        LIMIT $${params.length}`,
      params,
    );
    return rows.map((r) => ({
      id: r.id as string,
      reference: r.reference as string,
      topic: r.topic as SupportTicketRow['topic'],
      status: r.status as SupportStatus,
      accountEmail: r.account_email as string,
      replyEmail: r.reply_email as string,
      messageCount: r.message_count as number,
      lastMessageAt: (r.last_message_at as Date).toISOString(),
      lastAuthor: (r.last_author as SupportAuthor | null) ?? 'requester',
      emailFailed: r.last_email_error !== null,
    }));
  }

  async getTicket(id: string): Promise<SupportTicketDetail> {
    const ticket = await this.tickets.findOneBy({ id });
    if (!ticket) throw AppError.notFound(TICKET_MISSING);
    return this.detail(ticket);
  }

  async reply(
    staffUserId: string,
    id: string,
    message: string,
    close: boolean,
  ): Promise<SupportTicketDetail> {
    const body = message.trim();
    if (body.length === 0) throw AppError.invalidInput('message must not be empty');
    if (body.length > STAFF_MESSAGE_MAX) {
      throw AppError.invalidInput(`message must be 1 to ${STAFF_MESSAGE_MAX} characters`);
    }
    const token = newSupportToken();
    const { ticket, wasClosed } = await this.db.transaction(async (manager) => {
      const locked = await this.lockTicket(manager, id);
      const now = this.clock.now();
      const wasClosed = locked.status === 'closed';
      // Keep the first closing time only while that link still works; an expired one starts again.
      const keepClosedAt = wasClosed && isLinkUsable(locked, now);
      await manager.save(
        manager.create(SupportMessageEntity, {
          ticketId: locked.id,
          author: 'staff',
          staffUserId,
          body,
          createdAt: now,
        }),
      );
      // A reply to a closed ticket makes it answered again, unless this reply closes it.
      // Closing a closed ticket keeps its first closing time, like close() does.
      // The new link hash is stored only after the e-mail went out (see deliver), so a failed
      // send leaves the student's current link working.
      await manager.update(SupportTicketEntity, locked.id, {
        status: close ? 'closed' : 'answered',
        closedAt: close ? (keepClosedAt ? locked.closedAt : now) : null,
        lastMessageAt: now,
        updatedAt: now,
      });
      return { ticket: locked, wasClosed };
    });
    this.staffAction(staffUserId, 'support.replied', ticket.reference, { ticketId: ticket.id });
    if (close && !wasClosed) {
      this.staffAction(staffUserId, 'support.closed', ticket.reference, { ticketId: ticket.id });
    }
    await this.deliver(
      ticket,
      token,
      () =>
        replyEmail({
          to: ticket.replyEmail,
          reference: ticket.reference,
          reply: body,
          link: this.link(token),
        }),
      ticket.accessTokenHash,
    );
    return this.getTicket(id);
  }

  async close(staffUserId: string, id: string): Promise<SupportTicketDetail> {
    const { reference, changed } = await this.db.transaction(async (manager) => {
      const locked = await this.lockTicket(manager, id);
      // Closing a closed ticket changes nothing, so its 30 days keep counting from the first close.
      if (locked.status === 'closed') return { reference: locked.reference, changed: false };
      const now = this.clock.now();
      await manager.update(SupportTicketEntity, locked.id, {
        status: 'closed',
        closedAt: now,
        updatedAt: now,
      });
      return { reference: locked.reference, changed: true };
    });
    if (changed) this.staffAction(staffUserId, 'support.closed', reference, { ticketId: id });
    return this.getTicket(id);
  }

  async reopen(staffUserId: string, id: string): Promise<SupportTicketDetail> {
    const { reference, changed } = await this.db.transaction(async (manager) => {
      const locked = await this.lockTicket(manager, id);
      if (locked.status === 'open') return { reference: locked.reference, changed: false };
      await manager.update(SupportTicketEntity, locked.id, {
        status: 'open',
        closedAt: null,
        updatedAt: this.clock.now(),
      });
      return { reference: locked.reference, changed: true };
    });
    if (changed) this.staffAction(staffUserId, 'support.reopened', reference, { ticketId: id });
    return this.getTicket(id);
  }

  async resendEmail(staffUserId: string, id: string): Promise<SupportTicketDetail> {
    const token = newSupportToken();
    const { ticket, latestReply } = await this.db.transaction(async (manager) => {
      const locked = await this.lockTicket(manager, id);
      // A link that has expired cannot be revived by a new token: nothing changes, nothing is sent.
      if (!isLinkUsable(locked, this.clock.now())) throw AppError.conflict(RESEND_EXPIRED);
      await manager.update(SupportTicketEntity, locked.id, { updatedAt: this.clock.now() });
      // Equal timestamps fall back to the id.
      const latestReply = await manager.findOne(SupportMessageEntity, {
        where: { ticketId: locked.id, author: 'staff' },
        order: { createdAt: 'DESC', id: 'DESC' },
      });
      return { ticket: locked, latestReply };
    });
    this.staffAction(staffUserId, 'support.email_resent', ticket.reference, {
      ticketId: ticket.id,
    });
    // Like a reply, the new link takes over only once the e-mail went out (see deliver). Then the
    // old link stops working, which also cuts off a link that went to the wrong inbox. A failed
    // send keeps the old link working and records the error.
    await this.deliver(
      ticket,
      token,
      () =>
        latestReply
          ? replyEmail({
              to: ticket.replyEmail,
              reference: ticket.reference,
              reply: latestReply.body,
              link: this.link(token),
            })
          : confirmationEmail({
              to: ticket.replyEmail,
              reference: ticket.reference,
              link: this.link(token),
            }),
      ticket.accessTokenHash,
    );
    return this.getTicket(id);
  }

  // ================================================================ helpers

  private link(token: string): string {
    return supportLink(this.publicBaseUrl, token);
  }

  /** Locks the ticket row for the rest of the transaction, or NOT_FOUND. */
  private async lockTicket(manager: EntityManager, id: string): Promise<SupportTicketEntity> {
    const ticket = await manager.findOne(SupportTicketEntity, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!ticket) throw AppError.notFound(TICKET_MISSING);
    return ticket;
  }

  /** The staff view: the account is read live, staff names come from the users table. */
  private async detail(ticket: SupportTicketEntity): Promise<SupportTicketDetail> {
    const account = ticket.userId ? await this.users.findOneBy({ id: ticket.userId }) : null;
    const rows: {
      author: SupportAuthor;
      staff_name: string | null;
      body: string;
      created_at: Date;
    }[] = await this.db.query(
      `SELECT m.author, u.display_name AS staff_name, m.body, m.created_at
         FROM support_messages m LEFT JOIN users u ON u.id = m.staff_user_id
        WHERE m.ticket_id = $1 ORDER BY m.created_at ASC, m.id ASC`,
      [ticket.id],
    );
    return {
      id: ticket.id,
      reference: ticket.reference,
      topic: ticket.topic,
      status: ticket.status,
      accountEmail: ticket.accountEmail,
      replyEmail: ticket.replyEmail,
      createdAt: ticket.createdAt.toISOString(),
      lastMessageAt: ticket.lastMessageAt.toISOString(),
      sentSignedIn: ticket.sentSignedIn,
      lastEmailError: ticket.lastEmailError,
      account: account
        ? {
            id: account.id,
            displayName: account.displayName,
            email: account.email,
            role: account.role,
            suspended: account.suspended,
            createdAt: account.createdAt.toISOString(),
          }
        : null,
      messages: rows.map((m) => ({
        author: m.author,
        staffName: m.author === 'staff' ? m.staff_name : null,
        body: m.body,
        createdAt: m.created_at.toISOString(),
      })),
    };
  }

  /** Audit trail: who did what to which request. Never carries message text. */
  private staffAction(
    staffUserId: string,
    action: string,
    target: string,
    details: Record<string, unknown>,
  ): void {
    const event: StaffActionEvent = { staffUserId, action, target, at: this.clock.now(), details };
    this.events.emit(DomainEvent.StaffAction, event);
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
    // Messages with equal timestamps fall back to their id, so the order is always the same.
    return this.messages.find({ where: { ticketId }, order: { createdAt: 'ASC', id: 'ASC' } });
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

  /** Sends the confirmation of a new request. It does not repeat the message (support.rules). */
  private sendConfirmation(
    ticket: { id: string; reference: string },
    to: string,
    token: string,
  ): Promise<void> {
    return this.deliver(ticket, token, () =>
      confirmationEmail({ to, reference: ticket.reference, link: this.link(token) }),
    );
  }

  /**
   * Sends an e-mail. A failure is recorded on the ticket and never thrown.
   * token is the link in this e-mail. The result is written only while the ticket still holds the
   * expected link hash, so an older send that finishes late cannot overwrite a newer result.
   * Without replaces (the confirmation), the token's hash is already stored. With replaces (replies
   * and resends), the ticket still holds that older hash and the new link takes over only when the
   * e-mail went out.
   */
  private async deliver(
    ticket: { id: string; reference: string },
    token: string,
    build: () => EmailMessage,
    replaces?: string,
  ): Promise<void> {
    const { id, reference } = ticket;
    const newHash = hashSupportToken(token);
    const currentHash = replaces ?? newHash;
    if (!this.production) {
      // Development only: the fake e-mail adapter logs just the subject, so show the link here.
      this.logger.debug({ reference, link: this.link(token) }, 'Support link');
    }
    let error: string | null = null;
    try {
      await this.email.send(build());
    } catch (err) {
      // The change is already saved: whatever goes wrong here, the caller still gets the result.
      const reason = err instanceof AdapterUnavailableError ? err.reason : 'unexpected error';
      error = `E-mail could not be sent (${reason})`.slice(0, 255);
      this.logger.warn({ reference, reason }, 'Support e-mail not sent');
    }
    // True when the student now holds a new link that only this write would make work.
    const linkSent = error === null && replaces !== undefined;
    try {
      const result = await this.tickets.update(
        { id, accessTokenHash: currentHash },
        linkSent ? { lastEmailError: null, accessTokenHash: newHash } : { lastEmailError: error },
      );
      // No row matched: another reply or resend changed the link between our read and this write.
      // If our e-mail went out, its link was never stored, so tell staff to resend.
      if (linkSent && result.affected === 0) await this.markLinkNotSaved(id, reference);
    } catch {
      this.logger.warn({ reference }, 'Support e-mail result could not be recorded');
      // The e-mail went out but its link could not be saved: say so, so staff can resend.
      if (linkSent) await this.markLinkNotSaved(id, reference);
    }
  }

  /** Records on the current row (by id) that the newest e-mail's link does not work. Never throws. */
  private async markLinkNotSaved(id: string, reference: string): Promise<void> {
    try {
      await this.tickets.update({ id }, { lastEmailError: LINK_NOT_SAVED });
    } catch {
      this.logger.warn({ reference }, 'Support e-mail result could not be recorded');
    }
  }
}
