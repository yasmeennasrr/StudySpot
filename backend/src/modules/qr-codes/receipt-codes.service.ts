import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { AppError } from '../../common/errors/app-error';
import { ErrorCode } from '../../common/errors/error-codes';
import {
  CLOCK,
  PRESENCE,
  SURVEYS,
  type CreatedReceiptCode,
  type IClock,
  type IPresence,
  type IReceiptCodes,
  type ISurvey,
  type ReceiptCodeStatus,
  type ReceiptCodeView,
  type StoredSurvey,
  type SurveyAnswers,
} from '../../contracts';
import { ReceiptCodeEntity } from '../../db/entities';
import {
  expireStaleReceiptCodes,
  SCANNED_CODE_VALID_MINUTES,
  UNSCANNED_CODE_VALID_HOURS,
} from './receipt-code-expiry';

/** SEC-013 / UC-16 2b: receipt codes one venue may create in a rolling minute. */
export const RECEIPT_CODES_PER_MINUTE_DEFAULT = 10;
export function receiptCodesPerMinute(): number {
  const n = Number(process.env.RECEIPT_CODES_PER_MINUTE ?? RECEIPT_CODES_PER_MINUTE_DEFAULT);
  return Number.isInteger(n) && n > 0 ? n : RECEIPT_CODES_PER_MINUTE_DEFAULT;
}

/** 128 random bits in URL-safe base64 is always 22 characters (SDS 6.6.7, QR-001). */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const SCAN_WINDOW_MS = SCANNED_CODE_VALID_MINUTES * 60_000;
const UNSCANNED_MS = UNSCANNED_CODE_VALID_HOURS * 3_600_000;

/** details.reason values the app reacts to (PB-22, USE-008). */
export type ReceiptFailure =
  | 'RECEIPT_INVALID'
  | 'RECEIPT_EXPIRED'
  | 'RECEIPT_USED'
  | 'RECEIPT_CLAIMED'
  | 'RECEIPT_NOT_SCANNED'
  | 'VENUE_UNAVAILABLE'
  | 'RECEIPT_RATE_LIMITED';

const fail = (code: ErrorCode, reason: ReceiptFailure, message: string, extra = {}) =>
  new AppError(code, message, { reason, ...extra });

const INVALID = () =>
  fail(
    ErrorCode.NOT_FOUND,
    'RECEIPT_INVALID',
    'This is not a valid StudySpot receipt code. Scan the QR code on your receipt again.',
  );
const VENUE_GONE = () =>
  fail(
    ErrorCode.NOT_FOUND,
    'VENUE_UNAVAILABLE',
    'This venue no longer takes part in StudySpot, so its receipt codes do not work.',
  );
const CLAIMED = () =>
  fail(
    ErrorCode.NOT_ALLOWED,
    'RECEIPT_CLAIMED',
    'This receipt code is no longer valid: it was already used with another account. No points were awarded.',
  );
const WINDOW_OVER = () =>
  fail(
    ErrorCode.CONFLICT,
    'RECEIPT_EXPIRED',
    `The ${SCANNED_CODE_VALID_MINUTES} minutes to answer this receipt survey are over, so the code has expired. No points were awarded.`,
  );
const TOO_OLD = () =>
  fail(
    ErrorCode.CONFLICT,
    'RECEIPT_EXPIRED',
    `This receipt code has expired: codes must be scanned within ${UNSCANNED_CODE_VALID_HOURS} hours of the purchase.`,
  );

interface CodeRow {
  token: string;
  venue_id: string;
  venue_name: string;
  venue_active: boolean;
  status: ReceiptCodeStatus;
  created_at: Date;
  first_scan_at: Date | null;
  scanned_by_user_id: string | null;
}

/**
 * QR Codes (SDS 6.3; PB-21, PB-23; owner M6). Implements the receipt-code State pattern
 * (SDS 8): unused -> scanned -> used | expired, never back.
 *
 * Every state change is one conditional UPDATE (`... WHERE status = <expected>`), so
 * PostgreSQL's row lock decides races: two students scanning the same code at once
 * (QR-006), or one student pressing Submit twice (QR-008). Exactly one request wins;
 * the others re-read the code and get a clear reason.
 *
 * Survey and points: the code is reserved ('used') first, then ISurvey.submit stores
 * the answers and IRewards awards the points with the daily cap and the anti-abuse
 * rules (SDS 6.6.5; a QR survey counts as present through the scan). If storing fails,
 * the reservation is released so the student can try again within the window.
 * Reserving first means a code can never produce two surveys, even if the server
 * stops halfway (it fails closed: at worst one lost survey, never a double award).
 */
@Injectable()
export class ReceiptCodesService implements IReceiptCodes {
  private readonly logger = new Logger(ReceiptCodesService.name);
  private readonly publicBaseUrl: string;

  constructor(
    @Inject(SURVEYS) private readonly surveys: ISurvey,
    @Inject(PRESENCE) private readonly presence: IPresence,
    @Inject(CLOCK) private readonly clock: IClock,
    @InjectRepository(ReceiptCodeEntity) private readonly codes: Repository<ReceiptCodeEntity>,
    @InjectDataSource() private readonly db: DataSource,
    env: ConfigService,
  ) {
    this.publicBaseUrl = String(env.get('PUBLIC_BASE_URL', 'http://localhost:3000')).replace(
      /\/+$/,
      '',
    );
  }

  /** The address printed in the QR code; the phone camera opens it (QR-002, EIR-014). */
  linkFor(token: string): string {
    return `${this.publicBaseUrl}/receipt/${token}`;
  }

  // ------------------------------------------------------------------ PB-21 create

  async create(venueId: string, apiKeyId: string | null = null): Promise<CreatedReceiptCode> {
    const now = this.clock.now();
    const limit = receiptCodesPerMinute();
    const token = await this.db.transaction(async (tx) => {
      // One venue's requests take turns here, so the count below cannot be raced past.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
        `receipt_codes:${venueId}`,
      ]);
      const [venue] = await tx.query(`SELECT id FROM venues WHERE id = $1 AND active`, [venueId]);
      if (!venue) throw VENUE_GONE();
      const [{ n }] = (await tx.query(
        `SELECT count(*)::int AS n FROM receipt_codes WHERE venue_id = $1 AND created_at > $2`,
        [venueId, new Date(now.getTime() - 60_000)],
      )) as { n: number }[];
      if (n >= limit) {
        throw fail(
          ErrorCode.RATE_LIMITED,
          'RECEIPT_RATE_LIMITED',
          `This venue already created ${limit} receipt codes in the last minute. Wait a moment and try again.`,
          { limitPerMinute: limit },
        );
      }
      // Codes come only from the OS random generator (SEC-012). The primary key checks
      // uniqueness; a repeat (odds 1 in 2^128) simply draws again.
      for (let attempt = 0; attempt < 3; attempt++) {
        const candidate = randomBytes(16).toString('base64url');
        const inserted = (await tx.query(
          `INSERT INTO receipt_codes (token, venue_id, api_key_id, created_at, status)
           VALUES ($1, $2, $3, $4, 'unused')
           ON CONFLICT (token) DO NOTHING
           RETURNING token`,
          [candidate, venueId, apiKeyId, now],
        )) as { token: string }[];
        if (inserted.length) return candidate;
      }
      throw AppError.unavailable('Could not create a receipt code. Please try again.');
    });
    return {
      token,
      link: this.linkFor(token),
      venueId,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + UNSCANNED_MS).toISOString(),
    };
  }

  // -------------------------------------------------------------- PB-22/23 scan

  async scan(token: string, userId: string): Promise<ReceiptCodeView> {
    if (!TOKEN_PATTERN.test(token)) throw INVALID();
    const now = this.clock.now();
    // QR-006: the first scan binds the code to this student, atomically.
    const [claimed] = (await this.db.query(
      `UPDATE receipt_codes c
          SET status = 'scanned', first_scan_at = $2, scanned_by_user_id = $3
         FROM venues v
        WHERE c.token = $1 AND c.status = 'unused' AND c.created_at > $4
          AND v.id = c.venue_id AND v.active
       RETURNING c.venue_id, v.name AS venue_name`,
      [token, now, userId, new Date(now.getTime() - UNSCANNED_MS)],
    )) as [{ venue_id: string; venue_name: string }[], number];
    if (claimed.length) {
      const { venue_id: venueId, venue_name: venueName } = claimed[0];
      // A receipt scan counts the student as present for the crowd estimate (RT-008).
      await this.presence.recordReceiptScan(userId, venueId);
      return {
        token,
        venueId,
        venueName,
        status: 'scanned',
        expiresAt: new Date(now.getTime() + SCAN_WINDOW_MS).toISOString(),
      };
    }

    // Not claimed now: say exactly why.
    const code = await this.read(token);
    if (!code) throw INVALID();
    if (!code.venue_active) throw VENUE_GONE();
    switch (code.status) {
      case 'unused':
        // Only reached when the code is older than 24 hours (QR-009).
        await this.markExpired(token, 'unused');
        throw TOO_OLD();
      case 'scanned': {
        if (code.scanned_by_user_id !== userId) throw CLAIMED();
        const closesAt = code.first_scan_at!.getTime() + SCAN_WINDOW_MS;
        if (now.getTime() >= closesAt) {
          await this.markExpired(token, 'scanned');
          throw WINDOW_OVER();
        }
        // The same student opening the link again (e.g. after signing in): same window.
        return {
          token,
          venueId: code.venue_id,
          venueName: code.venue_name,
          status: 'scanned',
          expiresAt: new Date(closesAt).toISOString(),
        };
      }
      case 'used':
        if (code.scanned_by_user_id === userId) throw this.alreadySent();
        throw CLAIMED();
      case 'expired':
      default:
        if (code.scanned_by_user_id && code.scanned_by_user_id !== userId) throw CLAIMED();
        throw code.first_scan_at ? WINDOW_OVER() : TOO_OLD();
    }
  }

  // ----------------------------------------------------------- PB-23 submit

  async submitSurvey(token: string, userId: string, answers: SurveyAnswers): Promise<StoredSurvey> {
    if (!TOKEN_PATTERN.test(token)) throw INVALID();
    if (!answers.crowd && !answers.noise && !answers.wifi) {
      // Checked before the code is touched, so an empty form never uses it up (QR-011).
      throw AppError.invalidInput('Answer at least one survey question.');
    }
    const now = this.clock.now();
    // QR-006..QR-008: only the bound student, inside the window, once. The conditional
    // UPDATE is the lock: of several submissions at once, exactly one gets a row back.
    const [reserved] = (await this.db.query(
      `UPDATE receipt_codes c SET status = 'used'
         FROM venues v
        WHERE c.token = $1 AND c.status = 'scanned' AND c.scanned_by_user_id = $2
          AND c.first_scan_at > $3 AND v.id = c.venue_id AND v.active
       RETURNING c.venue_id`,
      [token, userId, new Date(now.getTime() - SCAN_WINDOW_MS)],
    )) as [{ venue_id: string }[], number];
    if (!reserved.length) throw await this.whyNotSubmittable(token, userId);
    const venueId = reserved[0].venue_id;

    let survey: StoredSurvey;
    try {
      survey = await this.surveys.submit({ userId, venueId, source: 'qr', answers });
    } catch (err) {
      // Nothing was stored: give the code back so the student can retry in the window.
      await this.db.query(
        `UPDATE receipt_codes SET status = 'scanned'
          WHERE token = $1 AND status = 'used' AND survey_id IS NULL`,
        [token],
      );
      throw err;
    }
    try {
      await this.db.query(
        `UPDATE receipt_codes SET survey_id = $2, points_awarded = $3 WHERE token = $1`,
        [token, survey.id, survey.pointsAwarded],
      );
    } catch (err) {
      // The survey and points are stored and the code is used; only the link is missing.
      this.logger.error(
        `Receipt code ${token.slice(0, 4)}… not linked to survey ${survey.id}: ${(err as Error).message}`,
      );
    }
    return survey;
  }

  /** QR-007, QR-009 (PB-38): scanned codes after 10 minutes, unscanned codes after 24 hours. */
  async expireStale(): Promise<number> {
    return expireStaleReceiptCodes(this.codes, this.clock.now());
  }

  // ---------------------------------------------------------------- helpers

  private async whyNotSubmittable(token: string, userId: string): Promise<AppError> {
    const code = await this.read(token);
    if (!code) return INVALID();
    if (!code.venue_active) return VENUE_GONE();
    if (code.scanned_by_user_id && code.scanned_by_user_id !== userId) return CLAIMED();
    switch (code.status) {
      case 'unused':
        return fail(
          ErrorCode.CONFLICT,
          'RECEIPT_NOT_SCANNED',
          'Open the receipt code first: scan the QR code on your receipt.',
        );
      case 'scanned':
        // Bound to this student, so the window must be over.
        await this.markExpired(token, 'scanned');
        return WINDOW_OVER();
      case 'used':
        return this.alreadySent();
      case 'expired':
      default:
        return code.first_scan_at ? WINDOW_OVER() : TOO_OLD();
    }
  }

  private alreadySent(): AppError {
    return fail(
      ErrorCode.CONFLICT,
      'RECEIPT_USED',
      'You already sent the survey for this receipt. Each receipt code works once.',
    );
  }

  private async read(token: string): Promise<CodeRow | null> {
    const [row] = (await this.db.query(
      `SELECT c.token, c.venue_id, v.name AS venue_name, v.active AS venue_active, c.status,
              c.created_at, c.first_scan_at, c.scanned_by_user_id
         FROM receipt_codes c JOIN venues v ON v.id = c.venue_id
        WHERE c.token = $1`,
      [token],
    )) as CodeRow[];
    return row ?? null;
  }

  /** Never overwrites a state another request reached first (e.g. 'used'). */
  private async markExpired(token: string, from: 'unused' | 'scanned'): Promise<void> {
    await this.db.query(`UPDATE receipt_codes SET status = 'expired' WHERE token = $1 AND status = $2`, [
      token,
      from,
    ]);
  }
}
