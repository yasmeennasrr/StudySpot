/**
 * Integration tests for receipt codes on a real PostgreSQL + PostGIS database, through
 * the HTTP API (owner M6, Hanna):
 *   PB-35 administrators register venues and issue / rotate / revoke API keys (UC-18)
 *   PB-21 venues create one-time codes with their key, 10 a minute (UC-16)
 *   PB-22 the student opens the code from its link; the first account owns it (UC-09)
 *   PB-23 one survey, by that account, within 10 minutes; races cannot use it twice
 * TC-M6-59..TC-M6-71. Time comes from a FakeClock, so each rule is checked at its boundary.
 * Uses the studyspot_test database (see ./test-database.ts); its schema is wiped.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { CLOCK } from '../../src/contracts';
import { buildDataSourceOptions } from '../../src/db/typeorm.options';
import { FakeClock } from '../../src/modules/clock/fake-clock';
import { TEST_DATABASE_URL } from './test-database';

process.env.NODE_ENV = 'test';
process.env.SCHEDULER_ENABLED = 'false';
process.env.THROTTLE_LIMIT = '10000';
process.env.STAFF_SIGNIN_LIMIT = '100';
process.env.SENDGRID_API_KEY = '';
process.env.PUBLIC_BASE_URL = 'https://studyspot.example/';
process.env.APP_WEB_URL = 'https://app.studyspot.example';
delete process.env.RECEIPT_CODES_PER_MINUTE;
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? TEST_DATABASE_URL;

const PASSWORD = 'devpass123';
const STAFF_PASSWORD = 'staffpass123';
const ADMIN = { id: '00000000-0000-4000-8000-0000000000a1', email: 'admin@studyspot.test' };
const MOD = { id: '00000000-0000-4000-8000-0000000000a2', email: 'mod@studyspot.test' };
const ZAMALEK = '6f1c2a10-0000-4000-8000-000000000002';
const MAADI = '6f1c2a10-0000-4000-8000-000000000003';
const DOKKI = '6f1c2a10-0000-4000-8000-000000000004';
const CLOSED_VENUE = '6f1c2a10-0000-4000-8000-000000000009';
const MISSING_VENUE = '6f1c2a10-0000-4000-8000-0000000000ff';
const TOKEN = /^[A-Za-z0-9_-]{22}$/;
const ALL = { crowd: 'not_crowded', noise: 'quiet', wifi: 'good' };

describe('Receipt codes and venue API keys on a real database (integration)', () => {
  let app: INestApplication;
  let db: DataSource;
  const clock = new FakeClock('2026-11-28T10:00:00+02:00');
  const api = () => request(app.getHttpServer());
  let userCount = 0;

  async function staff(email: string): Promise<string> {
    const res = await api().post('/api/v1/staff/session').send({ email, password: STAFF_PASSWORD });
    expect(res.status).toBe(200);
    return `Bearer ${res.body.staffToken}`;
  }

  /** A new student, signed in through the real API. */
  async function student(): Promise<{ id: string; auth: string }> {
    userCount += 1;
    const id = `00000000-0000-4000-8000-${String(userCount).padStart(12, '0')}`;
    const email = `student${userCount}@studyspot.test`;
    await db.query(
      `INSERT INTO users (id, email, password_hash, display_name, terms_accepted_at)
       VALUES ($1, $2, $3, $4, now())`,
      [id, email, await bcrypt.hash(PASSWORD, 4), `Student ${userCount}`],
    );
    const login = await api().post('/api/v1/auth/login').send({ email, password: PASSWORD });
    expect(login.status).toBe(200);
    return { id, auth: `Bearer ${login.body.accessToken}` };
  }

  /** Issues a key for a venue as the administrator; returns the secret. */
  async function issueKey(venueId: string): Promise<string> {
    const res = await api()
      .post(`/api/v1/staff/venues/${venueId}/api-key`)
      .set('Authorization', await staff(ADMIN.email));
    expect(res.status).toBe(201);
    return res.body.apiKey as string;
  }

  const createCode = (key?: string) => {
    const req = api().post('/api/v1/venue/receipt-codes');
    return key === undefined ? req : req.set('X-Venue-Api-Key', key);
  };
  const scan = (token: string, auth?: string) => {
    const req = api().post(`/api/v1/receipt-codes/${token}/scan`);
    return auth ? req.set('Authorization', auth) : req;
  };
  const submit = (token: string, auth: string, body: Record<string, unknown> = ALL) =>
    api().post(`/api/v1/receipt-codes/${token}/survey`).set('Authorization', auth).send(body);

  async function newCode(key: string): Promise<string> {
    const res = await createCode(key);
    expect(res.status).toBe(201);
    return res.body.token as string;
  }

  async function code(token: string) {
    const [row] = await db.query(
      `SELECT status, scanned_by_user_id, first_scan_at, survey_id, points_awarded, api_key_id
         FROM receipt_codes WHERE token = $1`,
      [token],
    );
    return row as {
      status: string;
      scanned_by_user_id: string | null;
      first_scan_at: Date | null;
      survey_id: string | null;
      points_awarded: number;
      api_key_id: string | null;
    };
  }

  /** Security-log rows are written by an async listener. */
  async function auditRows(action: string) {
    for (let i = 0; i < 20; i++) {
      const rows = await db.query(
        `SELECT action, target, details FROM audit_log WHERE action = $1 ORDER BY created_at`,
        [action],
      );
      if (rows.length) return rows as { action: string; target: string; details: Record<string, unknown> }[];
      await new Promise((r) => setTimeout(r, 50));
    }
    return [];
  }

  beforeAll(async () => {
    const admin = new DataSource(buildDataSourceOptions());
    await admin.initialize();
    await admin.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await admin.runMigrations();
    for (const [id, name, lng, lat, active] of [
      [ZAMALEK, 'Sample Quiet Corner (Zamalek)', 31.2197, 30.0626, true],
      [MAADI, 'Sample Group Hub (Maadi)', 31.2585, 29.9597, true],
      [DOKKI, 'Sample Reading Room (Dokki)', 31.2118, 30.0384, true],
      [CLOSED_VENUE, 'Sample Closed Café', 31.24, 30.05, false],
    ] as const) {
      await admin.query(
        `INSERT INTO venues (id, name, location, active)
         VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography, $5)`,
        [id, name, lng, lat, active],
      );
    }
    const hash = await bcrypt.hash(STAFF_PASSWORD, 4);
    for (const [u, role] of [
      [ADMIN, 'admin'],
      [MOD, 'moderator'],
    ] as const) {
      await admin.query(
        `INSERT INTO users (id, email, password_hash, display_name, role, terms_accepted_at)
         VALUES ($1, $2, $3, $4, $5, now())`,
        [u.id, u.email, hash, u.email.split('@')[0], role],
      );
    }
    await admin.destroy();

    const { AppModule } = await import('../../src/app.module');
    const { configureApp } = await import('../../src/main');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLOCK)
      .useValue(clock)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    // Listen once, so parallel requests never race supertest opening the server.
    await app.listen(0);
    db = app.get(DataSource);
  });

  afterAll(async () => {
    await app?.close();
  });

  /** Each test starts on its own day, so one test's codes never count towards
   * another test's per-minute limit or 24-hour window. */
  let testNumber = 0;
  let start: Date;
  beforeEach(() => {
    testNumber += 1;
    start = new Date(Date.parse('2026-11-28T10:00:00+02:00') + testNumber * 2 * 86_400_000);
    clock.set(start);
  });

  // -------------------------------------------------------------- PB-35 keys

  it('TC-M6-59 an administrator registers a venue: the key is shown once, only its SHA-256 hash and prefix are stored, and the security log has no secret (FR-043, SEC-011, FR-044)', async () => {
    const auth = await staff(ADMIN.email);
    const before = await api().get('/api/v1/staff/venues').set('Authorization', auth);
    expect(before.status).toBe(200);
    expect(before.body.find((v: { venueId: string }) => v.venueId === MAADI)).toMatchObject({
      venueName: 'Sample Group Hub (Maadi)',
      venueActive: true,
      activeKey: null,
      revokedKeys: 0,
      codesLast24h: 0,
    });

    const res = await api().post(`/api/v1/staff/venues/${MAADI}/api-key`).set('Authorization', auth);
    expect(res.status).toBe(201);
    const key: string = res.body.apiKey;
    expect(key).toMatch(/^ssv_[A-Za-z0-9_-]{43}$/);
    expect(res.body).toMatchObject({
      venueId: MAADI,
      venueName: 'Sample Group Hub (Maadi)',
      keyPrefix: key.slice(0, 12),
      replacedKeys: 0,
    });

    const rows = await db.query(`SELECT key_hash, key_prefix, revoked_at FROM venue_api_keys WHERE venue_id = $1`, [MAADI]);
    expect(rows).toEqual([
      {
        key_hash: createHash('sha256').update(key).digest('hex'),
        key_prefix: key.slice(0, 12),
        revoked_at: null,
      },
    ]);
    const [{ n }] = await db.query(
      `SELECT count(*)::int AS n FROM venue_api_keys WHERE key_hash = $1 OR key_prefix = $1`,
      [key],
    );
    expect(n).toBe(0); // the key itself is nowhere in the table

    const after = await api().get('/api/v1/staff/venues').set('Authorization', auth);
    const listed = after.body.find((v: { venueId: string }) => v.venueId === MAADI);
    expect(listed.activeKey).toMatchObject({ keyId: res.body.keyId, keyPrefix: key.slice(0, 12) });
    expect(JSON.stringify(after.body)).not.toContain(key);

    const log = await auditRows('venue_key.issued');
    expect(log.at(-1)).toMatchObject({ target: MAADI, details: { keyPrefix: key.slice(0, 12), replacedKeys: 0 } });
    expect(JSON.stringify(log)).not.toContain(key);
  });

  it('TC-M6-60 only administrators manage venue keys: moderators, students and guests are refused; unknown or closed venues get a clear error (FR-043, SEC-004)', async () => {
    const asMod = await staff(MOD.email);
    expect((await api().post(`/api/v1/staff/venues/${DOKKI}/api-key`).set('Authorization', asMod)).status).toBe(403);
    expect((await api().get('/api/v1/staff/venues').set('Authorization', asMod)).status).toBe(403);
    expect((await api().post(`/api/v1/staff/venues/${DOKKI}/api-key/revoke`).set('Authorization', asMod)).status).toBe(403);

    // An app (student) token is not a staff token.
    const s = await student();
    expect((await api().post(`/api/v1/staff/venues/${DOKKI}/api-key`).set('Authorization', s.auth)).status).toBe(401);
    expect((await api().post(`/api/v1/staff/venues/${DOKKI}/api-key`)).status).toBe(401);
    const [{ n }] = await db.query(`SELECT count(*)::int AS n FROM venue_api_keys WHERE venue_id = $1`, [DOKKI]);
    expect(n).toBe(0);

    const auth = await staff(ADMIN.email);
    const missing = await api().post(`/api/v1/staff/venues/${MISSING_VENUE}/api-key`).set('Authorization', auth);
    expect(missing.status).toBe(404);
    const closed = await api().post(`/api/v1/staff/venues/${CLOSED_VENUE}/api-key`).set('Authorization', auth);
    expect(closed.status).toBe(409);
    expect(closed.body.message).toContain('closed');
    expect((await api().post('/api/v1/staff/venues/not-a-uuid/api-key').set('Authorization', auth)).status).toBe(400);
  });

  it('TC-M6-61 issuing a new key revokes the old one at once, and a revoked key cannot create codes (SEC-011, UC-16 2a)', async () => {
    const first = await issueKey(DOKKI);
    expect((await createCode(first)).status).toBe(201);

    const auth = await staff(ADMIN.email);
    const rotated = await api().post(`/api/v1/staff/venues/${DOKKI}/api-key`).set('Authorization', auth);
    expect(rotated.status).toBe(201);
    expect(rotated.body.replacedKeys).toBe(1);
    const second: string = rotated.body.apiKey;
    expect(second).not.toBe(first);
    const oldTry = await createCode(first);
    expect(oldTry.status).toBe(401);
    expect(oldTry.body.message).toContain('revoked');
    expect((await createCode(second)).status).toBe(201);

    const revoke = await api().post(`/api/v1/staff/venues/${DOKKI}/api-key/revoke`).set('Authorization', auth);
    expect(revoke.status).toBe(200);
    expect(revoke.body).toEqual({ revoked: 1 });
    expect((await createCode(second)).status).toBe(401);
    // Safe to repeat.
    expect((await api().post(`/api/v1/staff/venues/${DOKKI}/api-key/revoke`).set('Authorization', auth)).body).toEqual({ revoked: 0 });
    const [{ active }] = await db.query(
      `SELECT count(*)::int AS active FROM venue_api_keys WHERE venue_id = $1 AND revoked_at IS NULL`,
      [DOKKI],
    );
    expect(active).toBe(0);
    expect((await auditRows('venue_key.revoked')).at(-1)).toMatchObject({ target: DOKKI });
  });

  // ------------------------------------------------------------ PB-21 create

  it('TC-M6-62 a registered venue creates a one-time code: 128-bit token, the link to print, stored unused for its venue and key (QR-001, QR-002, EIR-012, SEC-012)', async () => {
    const key = await issueKey(ZAMALEK);
    const res = await createCode(key);
    expect(res.status).toBe(201);
    expect(res.body.token).toMatch(TOKEN);
    expect(res.body).toEqual({
      token: res.body.token,
      link: `https://studyspot.example/receipt/${res.body.token}`,
      venueId: ZAMALEK,
      createdAt: clock.now().toISOString(),
      expiresAt: new Date(clock.now().getTime() + 24 * 3_600_000).toISOString(),
    });
    const [keyRow] = await db.query(`SELECT id FROM venue_api_keys WHERE venue_id = $1 AND revoked_at IS NULL`, [ZAMALEK]);
    expect(await code(res.body.token)).toMatchObject({
      status: 'unused',
      scanned_by_user_id: null,
      survey_id: null,
      api_key_id: keyRow.id,
    });
    // Every code is different (SEC-012).
    const more = new Set<string>([res.body.token]);
    for (let i = 0; i < 5; i++) more.add(await newCode(key));
    expect(more.size).toBe(6);
  });

  it('TC-M6-63 no code without a valid key: missing, malformed, unknown, revoked, or a closed venue (SEC-011, UC-16 2a)', async () => {
    const before = await db.query(`SELECT count(*)::int AS n FROM receipt_codes`);
    const none = await createCode();
    expect(none.status).toBe(401);
    expect(none.body.message).toContain('X-Venue-Api-Key');
    expect((await createCode('hello')).status).toBe(401);
    expect((await createCode(`ssv_${'A'.repeat(43)}`)).status).toBe(401);
    // An app token in the venue header is still not a venue key.
    const s = await student();
    expect((await createCode(s.auth)).status).toBe(401);

    // A venue that was closed after it got its key.
    const key = await issueKey(MAADI);
    await db.query(`UPDATE venues SET active = false WHERE id = $1`, [MAADI]);
    const closed = await createCode(key);
    expect(closed.status).toBe(403);
    await db.query(`UPDATE venues SET active = true WHERE id = $1`, [MAADI]);
    expect(await db.query(`SELECT count(*)::int AS n FROM receipt_codes`)).toEqual(before);
  });

  it('TC-M6-64 at most 10 codes per venue in a rolling minute, even when they are asked for at once; other venues are not affected (SEC-013, UC-16 2b)', async () => {
    const key = await issueKey(MAADI);
    const other = await issueKey(DOKKI);
    clock.advance({ hours: 2 });
    const burst = await Promise.all(Array.from({ length: 14 }, () => createCode(key)));
    const statuses = burst.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(10);
    expect(statuses.filter((s) => s === 429)).toHaveLength(4);
    const limited = burst.find((r) => r.status === 429)!;
    expect(limited.body).toMatchObject({ code: 'RATE_LIMITED', details: { reason: 'RECEIPT_RATE_LIMITED', limitPerMinute: 10 } });
    expect((await createCode(other)).status).toBe(201);

    clock.advance({ seconds: 59 });
    expect((await createCode(key)).status).toBe(429);
    clock.advance({ seconds: 1 }); // the first ten are now a minute old
    expect((await createCode(key)).status).toBe(201);
  });

  // --------------------------------------------------------- PB-22 open/claim

  it('TC-M6-65 the first signed-in student to open a code owns it: 10-minute window, check-in for the crowd estimate, re-opening keeps the same window; guests and staff accounts cannot claim (QR-003..QR-006, RT-008)', async () => {
    const key = await issueKey(ZAMALEK);
    const token = await newCode(key);

    const guest = await scan(token);
    expect(guest.status).toBe(401); // the app signs in first, then opens the code again
    expect((await code(token)).status).toBe('unused');

    const a = await student();
    const opened = await scan(token, a.auth);
    expect(opened.status).toBe(200);
    const closesAt = new Date(clock.now().getTime() + 10 * 60_000).toISOString();
    expect(opened.body).toEqual({
      token,
      venueId: ZAMALEK,
      venueName: 'Sample Quiet Corner (Zamalek)',
      status: 'scanned',
      expiresAt: closesAt,
    });
    expect(await code(token)).toMatchObject({ status: 'scanned', scanned_by_user_id: a.id });
    const presence = await db.query(
      `SELECT source, recorded_at FROM presence_records WHERE user_id = $1 AND venue_id = $2`,
      [a.id, ZAMALEK],
    );
    expect(presence).toEqual([{ source: 'receipt_scan', recorded_at: clock.now() }]);

    clock.advance({ minutes: 4 });
    const again = await scan(token, a.auth);
    expect(again.status).toBe(200);
    expect(again.body.expiresAt).toBe(closesAt); // the window never restarts

    // Staff accounts may sign in to the app, but receipt points are for students.
    const [{ id: staffAppUser }] = await db.query(
      `INSERT INTO users (email, password_hash, display_name, role, terms_accepted_at)
       VALUES ('mod2@studyspot.test', $1, 'Mod Two', 'moderator', now()) RETURNING id`,
      [await bcrypt.hash(PASSWORD, 4)],
    );
    const modLogin = await api().post('/api/v1/auth/login').send({ email: 'mod2@studyspot.test', password: PASSWORD });
    const other = await newCode(key);
    const staffTry = await scan(other, `Bearer ${modLogin.body.accessToken}`);
    expect(staffTry.status).toBe(403);
    expect(staffAppUser).toBeDefined();
    expect((await code(other)).status).toBe('unused');
  });

  it('TC-M6-66 a code owned by one student cannot be opened or answered by another, even when both scan at the same moment (QR-006, SEC-004)', async () => {
    const key = await issueKey(ZAMALEK);
    const a = await student();
    const b = await student();
    const token = await newCode(key);
    expect((await scan(token, a.auth)).status).toBe(200);

    const stolen = await scan(token, b.auth);
    expect(stolen.status).toBe(403);
    expect(stolen.body).toMatchObject({ code: 'NOT_ALLOWED', details: { reason: 'RECEIPT_CLAIMED' } });
    const answered = await submit(token, b.auth);
    expect(answered.status).toBe(403);
    expect(answered.body.details.reason).toBe('RECEIPT_CLAIMED');
    expect(await code(token)).toMatchObject({ status: 'scanned', scanned_by_user_id: a.id });

    // Race: 6 students open one fresh code together; exactly one owns it.
    const crowd = [a, b, ...(await Promise.all([student(), student(), student(), student()]))];
    const fresh = await newCode(key);
    const results = await Promise.all(crowd.map((s) => scan(fresh, s.auth)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 403)).toHaveLength(5);
    const winner = crowd[results.findIndex((r) => r.status === 200)];
    expect((await code(fresh)).scanned_by_user_id).toBe(winner.id);
  });

  // ---------------------------------------------------------- PB-23 submit

  it('TC-M6-67 the owner sends the survey within 10 minutes: stored as a QR survey, points from Rewards, the code becomes used and linked (QR-008, QR-010..QR-012, RWD-010)', async () => {
    const key = await issueKey(ZAMALEK);
    const s = await student();
    const token = await newCode(key);
    expect((await scan(token, s.auth)).status).toBe(200);
    clock.advance({ minutes: 9, seconds: 59 });

    const res = await submit(token, s.auth, { crowd: 'slightly_crowded', noise: 'quiet', wifi: 'not_used' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      venueId: ZAMALEK,
      userId: s.id,
      source: 'qr',
      answers: { crowd: 'slightly_crowded', noise: 'quiet', wifi: 'not_used' },
      pointsAwarded: 20, // crowd + noise; Wi-Fi "not used" earns nothing (RWD-002)
      noPointsReason: null,
    });
    expect(await code(token)).toMatchObject({ status: 'used', survey_id: res.body.id, points_awarded: 20 });
    const [survey] = await db.query(`SELECT source, user_id, points_awarded FROM surveys WHERE id = $1`, [res.body.id]);
    expect(survey).toEqual({ source: 'qr', user_id: s.id, points_awarded: 20 });
    const [{ points_balance }] = await db.query(`SELECT points_balance FROM users WHERE id = $1`, [s.id]);
    expect(points_balance).toBe(20);
    const records = await db.query(
      `SELECT condition_type, source_type FROM dynamic_records WHERE survey_id = $1 ORDER BY condition_type`,
      [res.body.id],
    );
    expect(records).toEqual([
      { condition_type: 'crowd', source_type: 'qr_survey' },
      { condition_type: 'noise', source_type: 'qr_survey' },
    ]);
  });

  it('TC-M6-68 a code is used once: a second send is refused, and 8 sends at the same moment store exactly one survey and award points once (QR-008, RWD-011)', async () => {
    const key = await issueKey(ZAMALEK);
    const s = await student();
    const token = await newCode(key);
    expect((await scan(token, s.auth)).status).toBe(200);

    const burst = await Promise.all(Array.from({ length: 8 }, () => submit(token, s.auth)));
    expect(burst.filter((r) => r.status === 201)).toHaveLength(1);
    const refused = burst.filter((r) => r.status === 409);
    expect(refused).toHaveLength(7);
    for (const r of refused) expect(r.body.details.reason).toBe('RECEIPT_USED');

    const again = await submit(token, s.auth);
    expect(again.status).toBe(409);
    expect(again.body.message).toContain('already sent');
    const reopened = await scan(token, s.auth);
    expect(reopened.status).toBe(409);
    expect(reopened.body.details.reason).toBe('RECEIPT_USED');

    const [{ n }] = await db.query(`SELECT count(*)::int AS n FROM surveys WHERE user_id = $1`, [s.id]);
    expect(n).toBe(1);
    const ledger = await db.query(`SELECT delta FROM points_ledger WHERE user_id = $1`, [s.id]);
    expect(ledger).toEqual([{ delta: 30 }]);
  });

  it('TC-M6-69 time limits: answers at 9:59 count, at 10:00 the code expires; an unscanned code works for 24 hours; an expired code earns nothing (QR-007, QR-009, USE-011)', async () => {
    const key = await issueKey(ZAMALEK);
    const s = await student();

    const late = await newCode(key);
    expect((await scan(late, s.auth)).status).toBe(200);
    clock.advance({ minutes: 10 });
    const tooLate = await submit(late, s.auth);
    expect(tooLate.status).toBe(409);
    expect(tooLate.body).toMatchObject({ code: 'CONFLICT', details: { reason: 'RECEIPT_EXPIRED' } });
    expect(tooLate.body.message).toContain('10 minutes');
    expect(await code(late)).toMatchObject({ status: 'expired', survey_id: null, points_awarded: 0 });
    expect((await scan(late, s.auth)).body.details.reason).toBe('RECEIPT_EXPIRED');

    clock.set(start);
    const old = await newCode(key);
    const fresh = await newCode(key);
    clock.advance({ hours: 23, minutes: 59 });
    expect((await scan(fresh, s.auth)).status).toBe(200);
    clock.advance({ minutes: 1 }); // `old` is now exactly 24 hours old
    const stale = await scan(old, s.auth);
    expect(stale.status).toBe(409);
    expect(stale.body.details.reason).toBe('RECEIPT_EXPIRED');
    expect((await code(old)).status).toBe('expired');

    const [{ n }] = await db.query(`SELECT count(*)::int AS n FROM surveys WHERE user_id = $1`, [s.id]);
    expect(n).toBe(0);
  });

  it('TC-M6-70 invalid sends are refused without using up the code: no answers, values off the scale, unknown fields, not-a-code, not opened yet (QR-011, QR-012, SEC-007)', async () => {
    const key = await issueKey(ZAMALEK);
    const s = await student();
    const token = await newCode(key);

    const notOpened = await submit(token, s.auth);
    expect(notOpened.status).toBe(409);
    expect(notOpened.body.details.reason).toBe('RECEIPT_NOT_SCANNED');

    expect((await scan(token, s.auth)).status).toBe(200);
    const empty = await submit(token, s.auth, {});
    expect(empty.status).toBe(400);
    expect(empty.body.message).toBe('Answer at least one survey question.');
    const offScale = await submit(token, s.auth, { noise: 'deafening' });
    expect(offScale.status).toBe(400);
    expect(offScale.body.details[0].field).toBe('noise');
    expect((await submit(token, s.auth, { crowd: 'not_crowded', points: 999 })).status).toBe(400);
    expect((await submit(token, s.auth, { crowd: 'not_crowded', userId: 'x' })).status).toBe(400);
    expect((await code(token)).status).toBe('scanned');

    const bogus = await submit('not-a-receipt-code', s.auth);
    expect(bogus.status).toBe(404);
    expect(bogus.body.details.reason).toBe('RECEIPT_INVALID');
    expect((await scan('AAAAAAAAAAAAAAAAAAAAAA', s.auth)).status).toBe(404);

    // The code still works for a valid answer.
    expect((await submit(token, s.auth, { wifi: 'good' })).status).toBe(201);
  });

  it('TC-M1-100 an administrator creates a receipt QR from the Staff Console without the venue key; it works like any code and is logged; others cannot', async () => {
    const adminAuth = await staff(ADMIN.email);
    const create = (venueId: string, auth: string) =>
      api().post(`/api/v1/staff/venues/${venueId}/receipt-codes`).set('Authorization', auth);
    const res = await create(DOKKI, adminAuth);
    expect(res.status).toBe(201);
    expect(res.body.token).toMatch(TOKEN);
    expect(res.body.venueId).toBe(DOKKI);
    expect(res.body.link).toContain(`/receipt/${res.body.token}`);
    expect(await code(res.body.token)).toMatchObject({ status: 'unused', api_key_id: null });

    // A student scans and answers it like a code from a till.
    const s = await student();
    expect((await scan(res.body.token, s.auth)).status).toBe(200);
    expect((await submit(res.body.token, s.auth)).status).toBe(201);

    const logged = await auditRows('receipt_code.created');
    expect(logged.at(-1)).toMatchObject({ action: 'receipt_code.created', target: DOKKI });
    expect(JSON.stringify(logged)).not.toContain(res.body.token);

    expect((await create(DOKKI, await staff(MOD.email))).status).toBe(403);
    expect((await create(DOKKI, s.auth)).status).toBe(401);
    expect((await create(CLOSED_VENUE, adminAuth)).status).toBeGreaterThanOrEqual(400);
    expect((await create('not-a-uuid', adminAuth)).status).toBe(400);
  });

  it('TC-M6-71 the receipt link page offers the app and the web app without claiming the code; the generator page and console page are served with no inline script (QR-003, EIR-014, DC-007)', async () => {
    const key = await issueKey(ZAMALEK);
    const token = await newCode(key);
    const page = await api().get(`/receipt/${token}`);
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.text).toContain(`href="studyspot://open/receipt/${token}"`);
    expect(page.text).toContain(`href="https://app.studyspot.example/#/receipt/${token}"`);
    expect(page.text).not.toContain('<script');
    expect((await code(token)).status).toBe('unused'); // opening the page claims nothing

    const bad = await api().get('/receipt/%3Cscript%3E');
    expect(bad.status).toBe(404);
    expect(bad.text).not.toContain('<script>');
    // It lives outside /api/v1.
    expect((await api().get(`/api/v1/receipt/${token}`)).status).toBe(404);

    const generator = await api().get('/venue/');
    expect(generator.status).toBe(200);
    expect(generator.text).toContain('src="venue.js"');
    expect(generator.text).not.toContain('<script>'); // only <script src=...> files (CSP)
    expect((await api().get('/venue/venue.js')).status).toBe(200);
    expect((await api().get('/venue/vendor/qrcode.js')).text).toContain('MIT license');
    const consolePage = await api().get('/console/pages/venue-keys.js');
    expect(consolePage.status).toBe(200);
    expect(consolePage.text).toContain("id: 'venues'");
  });
});
