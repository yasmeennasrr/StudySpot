/**
 * Integration test for support tickets on a real PostgreSQL database (design 2026-11-29).
 * Later support tasks add their tests to the describe block below.
 * Uses the studyspot_test database (see ./test-database.ts); its schema is wiped.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { EMAIL } from '../../src/contracts';
import type { FakeEmailAdapter } from '../../src/adapters/email/email-adapter.module';
import { buildDataSourceOptions } from '../../src/db/typeorm.options';
import { TEST_DATABASE_URL } from './test-database';

process.env.NODE_ENV = 'test';
process.env.SCHEDULER_ENABLED = 'false';
process.env.THROTTLE_LIMIT = '10000';
process.env.STAFF_SIGNIN_LIMIT = '100';
process.env.SUPPORT_CREATE_LIMIT = '1000';
process.env.SENDGRID_API_KEY = '';
process.env.SENDGRID_FROM_EMAIL = '';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? TEST_DATABASE_URL;

describe('Support tickets on a real database (integration)', () => {
  let app: INestApplication;
  let db: DataSource;
  let email: FakeEmailAdapter;
  const api = () => request(app.getHttpServer());
  const REFERENCE = /^SUP-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
  const INVALID_LINK = "This link isn't valid. Send a new request from the StudySpot app.";

  let seq = 0;
  /** Inserts a user (a student by default) and returns its id. */
  const seedUser = async (over: { email?: string; role?: string } = {}) => {
    seq += 1;
    const rows = await db.query(
      `INSERT INTO users (email, password_hash, display_name, role, terms_accepted_at)
       VALUES ($1, 'x', $2, $3, now()) RETURNING id`,
      [over.email ?? `user${seq}@studyspot.test`, `user${seq}`, over.role ?? 'user'],
    );
    return rows[0].id as string;
  };
  /** Inserts a ticket directly; the reference and token hash default to unique values. */
  const seedTicket = async (
    over: {
      reference?: string;
      tokenHash?: string;
      topic?: string;
      status?: string;
      accountEmail?: string;
      replyEmail?: string;
      userId?: string | null;
    } = {},
  ) => {
    seq += 1;
    const rows = await db.query(
      `INSERT INTO support_tickets (reference, topic, account_email, reply_email, status,
         access_token_hash, user_id, last_message_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now())
       RETURNING id`,
      [
        over.reference ?? `SUP-T${String(seq).padStart(5, '0')}`,
        over.topic ?? 'other',
        over.accountEmail ?? 'a@studyspot.test',
        over.replyEmail ?? 'a@studyspot.test',
        over.status ?? 'open',
        over.tokenHash ?? `hash-${seq}`,
        over.userId ?? null,
      ],
    );
    return rows[0].id as string;
  };
  /** Inserts a message and returns its id. */
  const seedMessage = async (
    ticketId: string,
    over: { author?: string; body?: string; staffUserId?: string | null } = {},
  ) => {
    const rows = await db.query(
      `INSERT INTO support_messages (ticket_id, author, staff_user_id, body)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [ticketId, over.author ?? 'requester', over.staffUserId ?? null, over.body ?? 'Hello'],
    );
    return rows[0].id as string;
  };

  beforeAll(async () => {
    const admin = new DataSource(buildDataSourceOptions());
    await admin.initialize();
    await admin.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await admin.runMigrations();
    await admin.destroy();

    const { AppModule } = await import('../../src/app.module');
    const { configureApp } = await import('../../src/main');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.listen(0);
    db = app.get(DataSource);
    email = app.get(EMAIL);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('TC-M1-109 support tables exist after migrations and a reference is unique', async () => {
    const [t] = await db.query(`SELECT to_regclass('support_tickets') AS t`);
    const [m] = await db.query(`SELECT to_regclass('support_messages') AS t`);
    expect(t.t).not.toBeNull();
    expect(m.t).not.toBeNull();

    await seedTicket({ reference: 'SUP-7K4Q2M' });
    await expect(seedTicket({ reference: 'SUP-7K4Q2M' })).rejects.toMatchObject({ code: '23505' });
  });

  it('TC-M1-110 support constraints: unique token hash, cascade, set null, enum check', async () => {
    // A token hash identifies one ticket.
    await seedTicket({ tokenHash: 'same-hash' });
    await expect(seedTicket({ tokenHash: 'same-hash' })).rejects.toMatchObject({ code: '23505' });

    // An unknown topic or status is refused by the enum type (invalid_text_representation).
    await expect(seedTicket({ topic: 'billing' })).rejects.toMatchObject({ code: '22P02' });
    await expect(seedTicket({ status: 'pending' })).rejects.toMatchObject({ code: '22P02' });

    // Deleting a ticket deletes its messages.
    const doomed = await seedTicket();
    await seedMessage(doomed);
    await seedMessage(doomed);
    await db.query(`DELETE FROM support_tickets WHERE id = $1`, [doomed]);
    const [{ n }] = await db.query(
      `SELECT count(*)::int AS n FROM support_messages WHERE ticket_id = $1`,
      [doomed],
    );
    expect(n).toBe(0);

    // Deleting a user keeps the tickets and messages and clears the links to the user.
    const student = await seedUser();
    const staff = await seedUser({ role: 'admin' });
    const ticket = await seedTicket({ userId: student });
    const message = await seedMessage(ticket, { author: 'staff', staffUserId: staff });
    await db.query(`DELETE FROM users WHERE id = ANY($1)`, [[student, staff]]);
    const [t] = await db.query(`SELECT user_id FROM support_tickets WHERE id = $1`, [ticket]);
    const [m] = await db.query(`SELECT staff_user_id FROM support_messages WHERE id = $1`, [
      message,
    ]);
    expect(t.user_id).toBeNull();
    expect(m.staff_user_id).toBeNull();
  });

  const body = (over: Record<string, unknown> = {}) => ({
    topic: 'account_suspended',
    accountEmail: 'ali@aucegypt.edu',
    replyEmail: 'reply@gmail.com',
    message: 'My account is suspended and I think it is a mistake.',
    ...over,
  });
  const create = (over: Record<string, unknown> = {}, auth?: string) => {
    const r = api().post('/api/v1/support/tickets');
    if (auth) r.set('Authorization', auth);
    return r.send(body(over));
  };
  const ticketRow = async (reference: string) => {
    const [row] = await db.query(`SELECT * FROM support_tickets WHERE reference = $1`, [reference]);
    return row;
  };
  /** Creates a ticket through the API and returns its reference and link token. */
  const openTicket = async (over: Record<string, unknown> = {}) => {
    const res = await create(over);
    expect(res.status).toBe(201);
    const link = /#t=([A-Za-z0-9_-]{22})/.exec(email.sent[email.sent.length - 1].text);
    return { reference: res.body.reference as string, token: link![1] };
  };

  describe('public flow', () => {
    let aliId: string;
    beforeAll(async () => {
      aliId = await seedUser({ email: 'ali@aucegypt.edu' });
      await db.query(`UPDATE users SET suspended = true WHERE id = $1`, [aliId]);
    });

    it('TC-M1-111 a request for an unknown and a known e-mail get the same answer', async () => {
      const before = email.sent.length;
      const known = await create({ replyEmail: 'same1@gmail.com' });
      expect(email.sent).toHaveLength(before + 1);
      expect(email.sent[before].to).toBe('same1@gmail.com');
      const unknown = await create({
        accountEmail: 'nobody@nowhere.test',
        replyEmail: 'same2@gmail.com',
      });
      // The unknown account gets an e-mail too, to its own reply address.
      expect(email.sent).toHaveLength(before + 2);
      expect(email.sent[before + 1].to).toBe('same2@gmail.com');
      expect(known.status).toBe(201);
      expect(unknown.status).toBe(201);
      expect(Object.keys(known.body)).toEqual(['reference']);
      expect(Object.keys(unknown.body)).toEqual(['reference']);
      expect(known.body.reference).toMatch(REFERENCE);
      expect(unknown.body.reference).toMatch(REFERENCE);

      // The account is matched without caring about case or spaces; an unknown one stays unlinked.
      const matched = await create({
        accountEmail: '  ALI@AUCEgypt.edu ',
        replyEmail: ' Same3@Gmail.com ',
      });
      const row = await ticketRow(matched.body.reference);
      expect(row.user_id).toBe(aliId);
      expect(row.account_email).toBe('ali@aucegypt.edu');
      expect(row.reply_email).toBe('same3@gmail.com');
      expect(row.sent_signed_in).toBe(false);
      expect((await ticketRow(unknown.body.reference)).user_id).toBeNull();
    });

    it('TC-M1-112 the confirmation goes to the reply e-mail with a working link', async () => {
      const res = await create({ replyEmail: 'real@gmail.com', message: 'Visit cheap-pills.example' });
      expect(res.status).toBe(201);
      const last = email.sent[email.sent.length - 1];
      expect(last.to).toBe('real@gmail.com');
      expect(last.text).toContain(res.body.reference);
      // The message is not repeated, so the form cannot mail arbitrary text to any address.
      expect(`${last.text} ${last.html}`).not.toContain('cheap-pills');
      const token = /#t=([A-Za-z0-9_-]+)/.exec(last.text)![1];

      const thread = await api().get(`/api/v1/support/by-token/${token}`);
      expect(thread.status).toBe(200);
      expect(thread.body.reference).toBe(res.body.reference);
      expect(thread.body.status).toBe('open');
      expect(thread.body.messages).toHaveLength(1);
      expect(Object.keys(thread.body).sort()).toEqual([
        'createdAt',
        'messages',
        'reference',
        'status',
        'topic',
      ]);
      expect(Object.keys(thread.body.messages[0]).sort()).toEqual(['author', 'body', 'createdAt']);
      expect(thread.body.messages[0]).toMatchObject({ author: 'requester' });
      const raw = JSON.stringify(thread.body);
      for (const forbidden of ['replyEmail', 'accountEmail', 'staffName', 'real@gmail.com']) {
        expect(raw).not.toContain(forbidden);
      }
      // Only the hash of the token is stored.
      const row = await ticketRow(res.body.reference);
      expect(row.access_token_hash).not.toBe(token);
      expect(row.access_token_hash).toHaveLength(64);
    });

    it('TC-M1-113 the student replies through the link and a closed ticket reopens', async () => {
      const { reference, token } = await openTicket({ replyEmail: 'reply1@gmail.com' });
      const sent = email.sent.length;
      await db.query(
        `UPDATE support_tickets SET last_message_at = now() - interval '1 hour' WHERE reference = $1`,
        [reference],
      );
      const lastBefore = (await ticketRow(reference)).last_message_at as Date;
      const res = await api()
        .post(`/api/v1/support/by-token/${token}/messages`)
        .send({ message: '  One more detail.  ' });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('open');
      expect(res.body.messages).toHaveLength(2);
      expect(res.body.messages[1]).toMatchObject({ author: 'requester', body: 'One more detail.' });
      expect(email.sent).toHaveLength(sent); // no e-mail about the student's own reply
      expect((await ticketRow(reference)).last_message_at.getTime()).toBeGreaterThan(
        lastBefore.getTime(),
      );

      // Answered, then the student writes: back to open.
      await db.query(`UPDATE support_tickets SET status = 'answered' WHERE reference = $1`, [
        reference,
      ]);
      const again = await api()
        .post(`/api/v1/support/by-token/${token}/messages`)
        .send({ message: 'Thanks' });
      expect(again.body.status).toBe('open');

      // Closed 29 days ago: the link works and a reply reopens it.
      await db.query(
        `UPDATE support_tickets SET status = 'closed', closed_at = now() - interval '29 days'
         WHERE reference = $1`,
        [reference],
      );
      const closed = await api().get(`/api/v1/support/by-token/${token}`);
      expect(closed.status).toBe(200);
      expect(closed.body.status).toBe('closed');
      const reopened = await api()
        .post(`/api/v1/support/by-token/${token}/messages`)
        .send({ message: 'Still need help' });
      expect(reopened.status).toBe(200);
      expect(reopened.body.status).toBe('open');
      const row = await ticketRow(reference);
      expect(row.closed_at).toBeNull();
      expect(row.status).toBe('open');
    });

    it('TC-M1-114 an unknown token or a link closed over 30 days ago is not found', async () => {
      const bad = await api().get('/api/v1/support/by-token/AAAAAAAAAAAAAAAAAAAAAA');
      expect(bad.status).toBe(404);
      expect(bad.body.code).toBe('NOT_FOUND');
      expect(bad.body.message).toBe(INVALID_LINK);
      const badPost = await api()
        .post('/api/v1/support/by-token/AAAAAAAAAAAAAAAAAAAAAA/messages')
        .send({ message: 'hi' });
      expect(badPost.status).toBe(404);
      expect(badPost.body.message).toBe(INVALID_LINK);

      const { reference, token } = await openTicket({ replyEmail: 'old@gmail.com' });
      await db.query(
        `UPDATE support_tickets SET status = 'closed', closed_at = now() - interval '31 days'
         WHERE reference = $1`,
        [reference],
      );
      const expired = await api().get(`/api/v1/support/by-token/${token}`);
      expect(expired.status).toBe(404);
      expect(expired.body.message).toBe(INVALID_LINK);
      const expiredPost = await api()
        .post(`/api/v1/support/by-token/${token}/messages`)
        .send({ message: 'hi' });
      expect(expiredPost.status).toBe(404);
    });

    it('TC-M1-115 a fourth unresolved request from the same reply e-mail is refused', async () => {
      const over = { replyEmail: 'Busy@gmail.com' };
      for (let i = 0; i < 3; i += 1) expect((await create(over)).status).toBe(201);
      const fourth = await create({ replyEmail: ' busy@gmail.com ' });
      expect(fourth.status).toBe(429);
      expect(fourth.body.code).toBe('RATE_LIMITED');
      expect(fourth.body.message).toBe(
        'You already have open requests. Reply to one of those from the link we e-mailed you.',
      );
      // A closed ticket no longer counts.
      await db.query(
        `UPDATE support_tickets SET status = 'closed', closed_at = now()
         WHERE id = (SELECT id FROM support_tickets WHERE reply_email = 'busy@gmail.com' LIMIT 1)`,
      );
      expect((await create(over)).status).toBe(201);
    });

    it('TC-M1-116 a signed-in request uses the real account; a bad token is ignored', async () => {
      const mail = 'active.student@studyspot.test';
      const id = await seedUser({ email: mail });
      await db.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [
        id,
        await bcrypt.hash('devpass123', 4),
      ]);
      const login = await api()
        .post('/api/v1/auth/login')
        .send({ email: mail, password: 'devpass123' });
      expect(login.status).toBe(200);

      const signedIn = await create(
        { accountEmail: 'someone.else@studyspot.test', replyEmail: 'si@gmail.com' },
        `Bearer ${login.body.accessToken}`,
      );
      expect(signedIn.status).toBe(201);
      const row = await ticketRow(signedIn.body.reference);
      expect(row.account_email).toBe(mail);
      expect(row.user_id).toBe(id);
      expect(row.sent_signed_in).toBe(true);

      const bad = await create({ replyEmail: 'si2@gmail.com' }, 'Bearer not.a.token');
      expect(bad.status).toBe(201);
      expect((await ticketRow(bad.body.reference)).sent_signed_in).toBe(false);

      // A suspended account's token fails verification, so it counts as signed out.
      await db.query(`UPDATE users SET suspended = true WHERE id = $1`, [id]);
      const suspended = await create(
        { replyEmail: 'si3@gmail.com' },
        `Bearer ${login.body.accessToken}`,
      );
      expect(suspended.status).toBe(201);
      const srow = await ticketRow(suspended.body.reference);
      expect(srow.sent_signed_in).toBe(false);
      expect(srow.account_email).toBe('ali@aucegypt.edu');
    });

    it('TC-M1-117 when the e-mail cannot be sent the ticket is kept and the error recorded', async () => {
      email.failNext();
      const res = await create({ replyEmail: 'fail@gmail.com' });
      expect(res.status).toBe(201);
      expect(res.body.reference).toMatch(REFERENCE);
      const row = await ticketRow(res.body.reference);
      expect(row.last_email_error).toBe('E-mail could not be sent (fake outage)');
      const [{ n }] = await db.query(
        `SELECT count(*)::int AS n FROM support_messages WHERE ticket_id = $1`,
        [row.id],
      );
      expect(n).toBe(1);
      const ok = await create({ replyEmail: 'fail2@gmail.com' });
      expect((await ticketRow(ok.body.reference)).last_email_error).toBeNull();
    });

    it('TC-M1-118 long, empty or whitespace-only messages, bad e-mails and topics are refused', async () => {
      const long = await create({ message: 'x'.repeat(2001), replyEmail: 'v1@gmail.com' });
      expect(long.status).toBe(400);
      const max = await create({ message: 'x'.repeat(2000), replyEmail: 'v2@gmail.com' });
      expect(max.status).toBe(201);
      expect((await create({ message: '   \n ' })).status).toBe(400);
      expect((await create({ message: '' })).status).toBe(400);
      expect((await create({ replyEmail: 'not-an-email' })).status).toBe(400);
      expect((await create({ accountEmail: `${'x'.repeat(250)}@a.co` })).status).toBe(400);
      expect((await create({ topic: 'billing' })).status).toBe(400);

      const { token } = await openTicket({ replyEmail: 'v3@gmail.com' });
      const post = (message: unknown) =>
        api().post(`/api/v1/support/by-token/${token}/messages`).send({ message });
      expect((await post('x'.repeat(2001))).status).toBe(400);
      expect((await post('  ')).status).toBe(400);
      expect((await post(undefined)).status).toBe(400);
      expect((await post('x'.repeat(2000))).status).toBe(200);
    });

    it('TC-M1-120 an unexpected e-mail error never turns a saved request into a failure', async () => {
      const spy = jest.spyOn(email, 'send').mockRejectedValueOnce(new Error('boom: secret text'));
      let res;
      try {
        res = await create({ replyEmail: 'plain@gmail.com' });
      } finally {
        spy.mockRestore();
      }
      expect(res.status).toBe(201);
      expect(Object.keys(res.body)).toEqual(['reference']);
      const row = await ticketRow(res.body.reference);
      expect(row.last_email_error).toBe('E-mail could not be sent (unexpected error)');
    });

    it('TC-M1-121 the request limits per client: creating and replying through a link', async () => {
      // Relies on configureApp's trust proxy setting, so X-Forwarded-For picks the client address.
      const previous = process.env.SUPPORT_CREATE_LIMIT;
      process.env.SUPPORT_CREATE_LIMIT = '2';
      try {
        const post = (n: number) =>
          api()
            .post('/api/v1/support/tickets')
            .set('X-Forwarded-For', '203.0.113.7')
            .send(body({ replyEmail: `limit${n}@gmail.com` }));
        expect((await post(1)).status).toBe(201);
        expect((await post(2)).status).toBe(201);
        const third = await post(3);
        expect(third.status).toBe(429);
        expect(third.body.code).toBe('RATE_LIMITED');
      } finally {
        if (previous === undefined) delete process.env.SUPPORT_CREATE_LIMIT;
        else process.env.SUPPORT_CREATE_LIMIT = previous;
      }

      const { token } = await openTicket({ replyEmail: 'limit-link@gmail.com' });
      const reply = () =>
        api()
          .post(`/api/v1/support/by-token/${token}/messages`)
          .set('X-Forwarded-For', '203.0.113.8')
          .send({ message: 'again' });
      for (let i = 0; i < 10; i += 1) expect((await reply()).status).toBe(200);
      const eleventh = await reply();
      expect(eleventh.status).toBe(429);
      expect(eleventh.body.code).toBe('RATE_LIMITED');
    });

    it('TC-M1-122 a reference clash is retried; a clash on another column is not', async () => {
      const rules = await import('../../src/modules/support/support.rules');
      const first = await openTicket({ replyEmail: 'retry1@gmail.com' });

      // The first reference tried already exists: the request still succeeds with a new one.
      const ref = jest.spyOn(rules, 'generateReference').mockReturnValueOnce(first.reference);
      let retried;
      try {
        retried = await create({ replyEmail: 'retry2@gmail.com' });
        expect(ref).toHaveBeenCalledTimes(2);
      } finally {
        ref.mockRestore();
      }
      expect(retried.status).toBe(201);
      expect(retried.body.reference).not.toBe(first.reference);
      expect(retried.body.reference).toMatch(REFERENCE);

      // A token-hash clash is a different constraint: it is not retried.
      const tok = jest.spyOn(rules, 'newSupportToken').mockReturnValue(first.token);
      let clash;
      try {
        clash = await create({ replyEmail: 'retry3@gmail.com' });
        expect(tok).toHaveBeenCalledTimes(1);
      } finally {
        tok.mockRestore();
      }
      expect(clash.status).toBe(500);
      const [{ n }] = await db.query(
        `SELECT count(*)::int AS n FROM support_tickets WHERE reply_email = 'retry3@gmail.com'`,
      );
      expect(n).toBe(0);
    });
  });

  describe('staff', () => {
    const STAFF_PASSWORD = 'staffpass123';
    const BASE = '/api/v1/staff/support/tickets';
    let adminId: string;
    let adminName: string;
    let adminAuth: string;
    let modAuth: string;
    let studentAuth: string;

    const signIn = async (mail: string) => {
      const res = await api()
        .post('/api/v1/staff/session')
        .send({ email: mail, password: STAFF_PASSWORD });
      expect(res.status).toBe(200);
      return `Bearer ${res.body.staffToken as string}`;
    };
    const get = (path: string, auth = adminAuth) =>
      api().get(`${BASE}${path}`).set('Authorization', auth);
    const post = (path: string, payload: object = {}, auth = adminAuth) =>
      api().post(`${BASE}${path}`).set('Authorization', auth).send(payload);
    const lastLinkToken = () => {
      const text = email.sent[email.sent.length - 1].text;
      return /#t=([A-Za-z0-9_-]{22})/.exec(text)![1];
    };
    /** A ticket made through the public API; returns its id too. */
    const made = async (replyEmail: string, over: Record<string, unknown> = {}) => {
      const t = await openTicket({ replyEmail, ...over });
      const [row] = await db.query(`SELECT id FROM support_tickets WHERE reference = $1`, [
        t.reference,
      ]);
      return { ...t, id: row.id as string };
    };
    /** Security-log rows are written by an async listener, so wait for them. */
    const auditRows = async (action: string, target: string) => {
      for (let i = 0; i < 40; i += 1) {
        const rows = await db.query(
          `SELECT action, target, details::text AS details, actor_id FROM audit_log
            WHERE action = $1 AND target = $2`,
          [action, target],
        );
        if (rows.length) return rows as { details: string; actor_id: string | null }[];
        await new Promise((r) => setTimeout(r, 50));
      }
      return [];
    };

    /** Polls audit_log every 50 ms (up to 3 s) until `expected` rows exist; returns the count. */
    const auditCount = async (action: string, target: string, expected: number) => {
      let n = 0;
      for (let i = 0; i < 60; i += 1) {
        [{ n }] = await db.query(
          `SELECT count(*)::int AS n FROM audit_log WHERE action = $1 AND target = $2`,
          [action, target],
        );
        if (n >= expected) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      return n;
    };

    beforeAll(async () => {
      const hash = await bcrypt.hash(STAFF_PASSWORD, 4);
      adminId = await seedUser({ email: 'support.admin@studyspot.test', role: 'admin' });
      const modId = await seedUser({ email: 'support.mod@studyspot.test', role: 'moderator' });
      await db.query(
        `UPDATE users SET password_hash = $1, display_name = 'Sam Support' WHERE id = $2`,
        [hash, adminId],
      );
      await db.query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [hash, modId]);
      adminName = 'Sam Support';
      adminAuth = await signIn('support.admin@studyspot.test');
      modAuth = await signIn('support.mod@studyspot.test');

      const studentId = await seedUser({ email: 'support.student@studyspot.test' });
      await db.query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [
        await bcrypt.hash('devpass123', 4),
        studentId,
      ]);
      const login = await api()
        .post('/api/v1/auth/login')
        .send({ email: 'support.student@studyspot.test', password: 'devpass123' });
      studentAuth = `Bearer ${login.body.accessToken as string}`;
    });

    it('TC-M1-123 admins see requests, unresolved first, and can filter and search', async () => {
      const dom = 'stafflist.test';
      const open = await seedTicket({ reference: 'SUP-LISTO1', replyEmail: `o@${dom}` });
      const answered = await seedTicket({
        reference: 'SUP-LISTA1',
        status: 'answered',
        replyEmail: `a@${dom}`,
        topic: 'sign_in',
      });
      const closed = await seedTicket({
        reference: 'SUP-LISTC1',
        status: 'closed',
        replyEmail: `c@${dom}`,
        accountEmail: 'Mixed.Case@studyspot.test',
      });
      await seedMessage(open);
      await seedMessage(answered);
      await seedMessage(answered, { author: 'staff' });
      await seedMessage(closed);
      // The closed one is the newest, to prove status outranks recency.
      await db.query(
        `UPDATE support_tickets SET last_message_at = now() + interval '1 hour' WHERE id = $1`,
        [closed],
      );
      await db.query(`UPDATE support_tickets SET last_email_error = 'x' WHERE id = $1`, [answered]);

      const list = await get(`?q=${dom}`);
      expect(list.status).toBe(200);
      expect(list.body.map((t: { reference: string }) => t.reference)).toEqual([
        'SUP-LISTO1',
        'SUP-LISTA1',
      ]);
      expect(list.body[1]).toMatchObject({
        id: answered,
        topic: 'sign_in',
        status: 'answered',
        messageCount: 2,
        lastAuthor: 'staff',
        emailFailed: true,
      });
      expect(list.body[0]).toMatchObject({
        messageCount: 1,
        lastAuthor: 'requester',
        emailFailed: false,
      });
      expect(Object.keys(list.body[0]).sort()).toEqual([
        'accountEmail',
        'emailFailed',
        'id',
        'lastAuthor',
        'lastMessageAt',
        'messageCount',
        'reference',
        'replyEmail',
        'status',
        'topic',
      ]);

      const all = await get(`?q=${dom}&status=all`);
      expect(all.body.map((t: { reference: string }) => t.reference)).toEqual([
        'SUP-LISTO1',
        'SUP-LISTA1',
        'SUP-LISTC1',
      ]);
      const onlyClosed = await get(`?q=${dom}&status=closed`);
      expect(onlyClosed.body).toHaveLength(1);
      expect((await get(`?q=${dom}&status=open`)).body).toHaveLength(1);
      expect((await get(`?q=${dom}&status=unresolved`)).body).toHaveLength(2);
      expect((await get(`?q=${dom}&status=all&topic=sign_in`)).body).toHaveLength(1);

      // q: trimmed, case-insensitive, over reference, account e-mail and reply e-mail.
      expect((await get('?q=%20%20sup-listc1%20&status=all')).body).toHaveLength(1);
      expect((await get('?q=MIXED.case&status=all')).body).toHaveLength(1);
      expect((await get(`?q=C@${dom.toUpperCase()}&status=all`)).body).toHaveLength(1);
      // LIKE wildcards are plain characters.
      expect((await get('?q=%25&status=all')).body).toHaveLength(0);
      expect((await get('?q=SUP-LIST_1&status=all')).body).toHaveLength(0);

      // limit bounds.
      expect((await get(`?q=${dom}&status=all&limit=2`)).body).toHaveLength(2);
      expect((await get(`?q=${dom}&status=all&limit=1`)).body).toHaveLength(1);
      expect((await get('?limit=200')).status).toBe(200);
      for (const bad of [
        'limit=0',
        'limit=201',
        'limit=abc',
        'status=pending',
        'topic=billing',
        'q=',
        `q=${'x'.repeat(101)}`,
      ]) {
        expect((await get(`?${bad}`)).status).toBe(400);
      }
      // 100 characters are fine.
      expect((await get(`?q=${'x'.repeat(100)}`)).status).toBe(200);
    });

    it('TC-M1-124 an admin reply e-mails the student and marks the request answered', async () => {
      const t = await made('reply-flow@gmail.com');
      const before = email.sent.length;
      await db.query(
        `UPDATE support_tickets SET last_message_at = now() - interval '1 hour' WHERE id = $1`,
        [t.id],
      );

      const res = await post(`/${t.id}/replies`, { message: '  We reactivated your account.  ' });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('answered');
      expect(res.body.id).toBe(t.id);
      const last = res.body.messages[res.body.messages.length - 1];
      expect(last).toMatchObject({
        author: 'staff',
        staffName: adminName,
        body: 'We reactivated your account.',
      });
      expect(res.body.messages[0]).toMatchObject({ author: 'requester', staffName: null });
      expect(res.body.lastEmailError).toBeNull();
      expect(new Date(res.body.lastMessageAt).getTime()).toBeGreaterThan(Date.now() - 60_000);

      expect(email.sent).toHaveLength(before + 1);
      const mail = email.sent[before];
      expect(mail.to).toBe('reply-flow@gmail.com');
      expect(mail.subject).toBe(`StudySpot support replied to ${t.reference}`);
      expect(mail.text).toContain('We reactivated your account.');

      // The new link works, shows the reply and never the staff name; the old link is gone.
      const thread = await api().get(`/api/v1/support/by-token/${lastLinkToken()}`);
      expect(thread.status).toBe(200);
      expect(thread.body.status).toBe('answered');
      expect(thread.body.messages[1]).toMatchObject({
        author: 'staff',
        body: 'We reactivated your account.',
      });
      expect(JSON.stringify(thread.body)).not.toContain('staffName');
      expect(JSON.stringify(thread.body)).not.toContain(adminName);
      expect((await api().get(`/api/v1/support/by-token/${t.token}`)).status).toBe(404);

      // The detail view and the list agree.
      const detail = await get(`/${t.id}`);
      expect(detail.status).toBe(200);
      expect(detail.body.messages).toHaveLength(2);
      expect(detail.body.replyEmail).toBe('reply-flow@gmail.com');

      // Invalid replies: empty, whitespace-only, too long; max length is fine.
      for (const message of ['', '   \n ', 'x'.repeat(4001)]) {
        expect((await post(`/${t.id}/replies`, { message })).status).toBe(400);
      }
      expect((await post(`/${t.id}/replies`, {})).status).toBe(400);
      expect((await post(`/${t.id}/replies`, { message: 'ok', close: 'yes' })).status).toBe(400);
      // Only a real boolean is accepted: the strings "true" and "false" are refused.
      for (const close of ['false', 'true', 1, 0, 'yes']) {
        expect((await post(`/${t.id}/replies`, { message: 'ok', close })).status).toBe(400);
      }
      expect((await post(`/${t.id}/replies`, { message: 'ok', close: false })).status).toBe(200);
      expect((await post(`/${t.id}/replies`, { message: 'x'.repeat(4000) })).status).toBe(200);

      // Unknown and malformed ids.
      const missing = '00000000-0000-4000-8000-00000000dead';
      for (const [res2, code] of [
        [await get(`/${missing}`), 404],
        [await post(`/${missing}/replies`, { message: 'hi' }), 404],
        [await post(`/${missing}/close`), 404],
        [await post(`/${missing}/reopen`), 404],
        [await post(`/${missing}/resend-email`), 404],
        [await get('/not-a-uuid'), 400],
        [await post('/not-a-uuid/close'), 400],
      ] as const) {
        expect(res2.status).toBe(code);
      }
      expect((await get(`/${missing}`)).body.code).toBe('NOT_FOUND');
    });

    it('TC-M1-125 send and close, close, reopen, and a student message on a closed request', async () => {
      const t = await made('close-flow@gmail.com');
      const sent = await post(`/${t.id}/replies`, { message: 'All sorted.', close: true });
      expect(sent.status).toBe(200);
      expect(sent.body.status).toBe('closed');
      const [row] = await db.query(`SELECT closed_at FROM support_tickets WHERE id = $1`, [t.id]);
      expect(row.closed_at).not.toBeNull();
      const token = lastLinkToken();
      expect((await api().get(`/api/v1/support/by-token/${token}`)).body.status).toBe('closed');

      // Closing again keeps the first closing time (set an hour back, so a new one would differ).
      await db.query(
        `UPDATE support_tickets SET closed_at = now() - interval '1 hour' WHERE id = $1`,
        [t.id],
      );
      const [{ closed_at: first }] = await db.query(
        `SELECT closed_at FROM support_tickets WHERE id = $1`,
        [t.id],
      );
      const again = await post(`/${t.id}/close`);
      expect(again.status).toBe(200);
      const [row2] = await db.query(`SELECT closed_at FROM support_tickets WHERE id = $1`, [t.id]);
      expect((row2.closed_at as Date).getTime()).toBe((first as Date).getTime());

      const reopened = await post(`/${t.id}/reopen`);
      expect(reopened.status).toBe(200);
      expect(reopened.body.status).toBe('open');
      const [row3] = await db.query(`SELECT closed_at FROM support_tickets WHERE id = $1`, [t.id]);
      expect(row3.closed_at).toBeNull();

      const closed = await post(`/${t.id}/close`);
      expect(closed.body.status).toBe('closed');
      const [row4] = await db.query(`SELECT closed_at FROM support_tickets WHERE id = $1`, [t.id]);
      expect(row4.closed_at).not.toBeNull();

      // The student writes on the closed request (within 30 days): it is open again.
      const student = await api()
        .post(`/api/v1/support/by-token/${token}/messages`)
        .send({ message: 'Thanks, one more thing' });
      expect(student.status).toBe(200);
      expect(student.body.status).toBe('open');
      expect((await get(`/${t.id}`)).body.status).toBe('open');

      // A plain reply on a closed request makes it answered again.
      await post(`/${t.id}/close`);
      const reply = await post(`/${t.id}/replies`, { message: 'Welcome back' });
      expect(reply.body.status).toBe('answered');
      const [row5] = await db.query(`SELECT closed_at FROM support_tickets WHERE id = $1`, [t.id]);
      expect(row5.closed_at).toBeNull();
      // Reopening an answered request makes it open.
      expect((await post(`/${t.id}/reopen`)).body.status).toBe('open');

      // A close of a closed request and a reopen of an open one change nothing and write no audit row.
      // Real changes: closed three times (send and close, then twice after a reopen), reopened twice.
      expect((await post(`/${t.id}/reopen`)).status).toBe(200);
      // Wait for the real rows; an extra row from a no-op would be written before the last ones.
      expect(await auditCount('support.reopened', t.reference, 2)).toBe(2);
      expect(await auditCount('support.closed', t.reference, 3)).toBe(3);
      const counts = await db.query(
        `SELECT action, count(*)::int AS n FROM audit_log
          WHERE target = $1 AND action LIKE 'support.%' GROUP BY action`,
        [t.reference],
      );
      const byAction = Object.fromEntries(
        counts.map((c: { action: string; n: number }) => [c.action, c.n]),
      );
      expect(byAction['support.closed']).toBe(3);
      expect(byAction['support.reopened']).toBe(2);
    });

    it('TC-M1-126 resend rotates the link; with no reply it sends the confirmation', async () => {
      const t = await made('resend-flow@gmail.com');
      const before = email.sent.length;
      // No staff reply yet: the confirmation is sent again.
      const resent = await post(`/${t.id}/resend-email`);
      expect(resent.status).toBe(200);
      expect(email.sent).toHaveLength(before + 1);
      expect(email.sent[before].to).toBe('resend-flow@gmail.com');
      expect(email.sent[before].subject).toBe(`We got your StudySpot request ${t.reference}`);
      const fresh = lastLinkToken();
      expect(fresh).not.toBe(t.token);
      expect((await api().get(`/api/v1/support/by-token/${t.token}`)).status).toBe(404);
      expect((await api().get(`/api/v1/support/by-token/${fresh}`)).status).toBe(200);

      // After a reply it re-sends the latest reply, with another new link.
      await post(`/${t.id}/replies`, { message: 'First answer' });
      await post(`/${t.id}/replies`, { message: 'Second answer' });
      const stored = await db.query(`SELECT access_token_hash FROM support_tickets WHERE id = $1`, [
        t.id,
      ]);
      await post(`/${t.id}/resend-email`);
      const mail = email.sent[email.sent.length - 1];
      expect(mail.subject).toBe(`StudySpot support replied to ${t.reference}`);
      expect(mail.text).toContain('Second answer');
      expect(mail.text).not.toContain('First answer');
      const newest = lastLinkToken();
      expect((await api().get(`/api/v1/support/by-token/${newest}`)).status).toBe(200);
      expect((await api().get(`/api/v1/support/by-token/${fresh}`)).status).toBe(404);
      const after = await db.query(`SELECT access_token_hash FROM support_tickets WHERE id = $1`, [
        t.id,
      ]);
      expect(after[0].access_token_hash).not.toBe(stored[0].access_token_hash);
      // The status is not touched by a resend.
      expect((await get(`/${t.id}`)).body.status).toBe('answered');
    });

    it('TC-M1-127 the detail shows the account live, including a suspension and its reactivation', async () => {
      const id = await seedUser({ email: 'suspended.student@studyspot.test' });
      await db.query(`UPDATE users SET suspended = true WHERE id = $1`, [id]);
      const t = await made('susp@gmail.com', { accountEmail: 'suspended.student@studyspot.test' });

      const detail = await get(`/${t.id}`);
      expect(detail.status).toBe(200);
      expect(detail.body.account).toMatchObject({
        id,
        email: 'suspended.student@studyspot.test',
        role: 'user',
        suspended: true,
      });
      expect(Object.keys(detail.body.account).sort()).toEqual([
        'createdAt',
        'displayName',
        'email',
        'id',
        'role',
        'suspended',
      ]);
      expect(detail.body).toMatchObject({
        sentSignedIn: false,
        lastEmailError: null,
        topic: 'account_suspended',
      });

      const reactivated = await api()
        .post(`/api/v1/staff/accounts/${id}/reactivate`)
        .set('Authorization', adminAuth);
      expect(reactivated.status).toBe(200);
      expect((await get(`/${t.id}`)).body.account.suspended).toBe(false);

      // No matching account: null. An account deleted later: null as well.
      const stranger = await made('stranger@gmail.com', {
        accountEmail: 'nobody.at.all@nowhere.test',
      });
      expect((await get(`/${stranger.id}`)).body.account).toBeNull();
      await db.query(`DELETE FROM users WHERE id = $1`, [id]);
      expect((await get(`/${t.id}`)).body.account).toBeNull();
    });

    it('TC-M1-128 only administrators may use the staff support routes', async () => {
      const t = await made('access@gmail.com');
      const routes: [string, string][] = [
        ['get', ''],
        ['get', `/${t.id}`],
        ['post', `/${t.id}/replies`],
        ['post', `/${t.id}/close`],
        ['post', `/${t.id}/reopen`],
        ['post', `/${t.id}/resend-email`],
      ];
      for (const [method, path] of routes) {
        const call = (auth?: string) => {
          const r =
            method === 'get'
              ? api().get(`${BASE}${path}`)
              : api().post(`${BASE}${path}`).send({ message: 'hi' });
          return auth ? r.set('Authorization', auth) : r;
        };
        expect((await call(modAuth)).status).toBe(403);
        expect((await call(studentAuth)).status).toBe(401);
        expect((await call()).status).toBe(401);
      }
      // Nothing changed.
      expect((await get(`/${t.id}`)).body.status).toBe('open');
      expect((await get(`/${t.id}`)).body.messages).toHaveLength(1);
    });

    it('TC-M1-129 replying, closing, reopening and resending are logged without message text', async () => {
      const t = await made('audit@gmail.com');
      const secret = 'Our private diagnosis XYZZY';
      await post(`/${t.id}/replies`, { message: secret, close: true });
      await post(`/${t.id}/reopen`);
      await post(`/${t.id}/close`);
      await post(`/${t.id}/resend-email`);

      for (const action of [
        'support.replied',
        'support.closed',
        'support.reopened',
        'support.email_resent',
      ]) {
        const rows = await auditRows(action, t.reference);
        expect(rows.length).toBeGreaterThanOrEqual(1);
        for (const row of rows) {
          expect(JSON.parse(row.details)).toEqual({ ticketId: t.id });
          expect(row.details).not.toContain('XYZZY');
          expect(row.actor_id).toBe(adminId);
        }
      }
      // Two closes took effect (send and close, then close after the reopen), so two rows.
      expect(await auditRows('support.closed', t.reference)).toHaveLength(2);
      const all = await db.query(
        `SELECT details::text AS d, target FROM audit_log WHERE target = $1`,
        [t.reference],
      );
      expect(JSON.stringify(all)).not.toContain(secret);
    });

    it('TC-M1-130 an e-mail that cannot be sent never fails a reply or a resend; a resend clears the error', async () => {
      const t = await made('mailfail@gmail.com');
      email.failNext();
      const res = await post(`/${t.id}/replies`, { message: 'Hello again' });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('answered');
      expect(res.body.lastEmailError).toBe('E-mail could not be sent (fake outage)');
      expect(res.body.messages).toHaveLength(2);
      const listed = await get('?q=mailfail@gmail.com');
      expect(listed.body[0].emailFailed).toBe(true);

      const resent = await post(`/${t.id}/resend-email`);
      expect(resent.status).toBe(200);
      expect(resent.body.lastEmailError).toBeNull();
      expect(email.sent[email.sent.length - 1].text).toContain('Hello again');

      // A resend that fails records the error and keeps the current link working (the student never
      // got a new one); the status and the conversation stay as they were. A later resend that goes
      // out cuts the old link off and gives a working one.
      const before = lastLinkToken();
      const sentBefore = email.sent.length;
      const spy = jest.spyOn(email, 'send').mockRejectedValueOnce(new Error('boom: secret text'));
      try {
        const failed = await post(`/${t.id}/resend-email`);
        expect(failed.status).toBe(200);
        expect(failed.body.lastEmailError).toBe('E-mail could not be sent (unexpected error)');
        expect(failed.body.status).toBe('answered');
        expect(failed.body.messages).toHaveLength(2);
      } finally {
        spy.mockRestore();
      }
      expect(email.sent).toHaveLength(sentBefore);
      expect((await api().get(`/api/v1/support/by-token/${before}`)).status).toBe(200);
      const fixed = await post(`/${t.id}/resend-email`);
      expect(fixed.body.lastEmailError).toBeNull();
      expect(lastLinkToken()).not.toBe(before);
      expect((await api().get(`/api/v1/support/by-token/${before}`)).status).toBe(404);
      expect((await api().get(`/api/v1/support/by-token/${lastLinkToken()}`)).status).toBe(200);
    });

    it('TC-M1-131 resend is refused for a request closed more than 30 days ago', async () => {
      const t = await made('expired-resend@gmail.com');
      await db.query(
        `UPDATE support_tickets SET status = 'closed', closed_at = now() - interval '31 days' WHERE id = $1`,
        [t.id],
      );
      const [{ access_token_hash: hashBefore }] = await db.query(
        `SELECT access_token_hash FROM support_tickets WHERE id = $1`,
        [t.id],
      );
      const sent = email.sent.length;
      const res = await post(`/${t.id}/resend-email`);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('CONFLICT');
      expect(res.body.message).toBe(
        'This request was closed more than 30 days ago. Reopen it or send a reply to give the student a working link.',
      );
      expect(email.sent).toHaveLength(sent);
      const [{ access_token_hash: hashAfter }] = await db.query(
        `SELECT access_token_hash FROM support_tickets WHERE id = $1`,
        [t.id],
      );
      expect(hashAfter).toBe(hashBefore);
      // Reopening makes the link usable again, and then a resend works. Its audit row, once
      // written, shows the refused resend left none before it.
      expect((await post(`/${t.id}/reopen`)).status).toBe(200);
      expect(await auditCount('support.reopened', t.reference, 1)).toBe(1);
      expect(await auditCount('support.email_resent', t.reference, 0)).toBe(0);
      expect((await post(`/${t.id}/resend-email`)).status).toBe(200);
      expect(email.sent).toHaveLength(sent + 1);
    });

    it('TC-M1-132 a reply whose e-mail fails keeps the current link working', async () => {
      const t = await made('reply-fail-link@gmail.com');
      email.failNext();
      const res = await post(`/${t.id}/replies`, { message: 'You are back in.' });
      expect(res.status).toBe(200);
      expect(res.body.lastEmailError).toBe('E-mail could not be sent (fake outage)');
      // The student never got a new link, so the old one still works and shows the reply.
      const thread = await api().get(`/api/v1/support/by-token/${t.token}`);
      expect(thread.status).toBe(200);
      expect(thread.body.status).toBe('answered');
      expect(thread.body.messages[1]).toMatchObject({ author: 'staff', body: 'You are back in.' });

      // A resend then rotates the link as usual.
      const resent = await post(`/${t.id}/resend-email`);
      expect(resent.body.lastEmailError).toBeNull();
      expect((await api().get(`/api/v1/support/by-token/${t.token}`)).status).toBe(404);
      expect((await api().get(`/api/v1/support/by-token/${lastLinkToken()}`)).status).toBe(200);
    });

    it('TC-M1-133 send and close on a closed request keeps the first closing time and logs one close', async () => {
      const t = await made('reclose@gmail.com');
      await post(`/${t.id}/close`);
      // An hour back, so a new closing time would differ.
      await db.query(
        `UPDATE support_tickets SET closed_at = now() - interval '1 hour' WHERE id = $1`,
        [t.id],
      );
      const [first] = await db.query(`SELECT closed_at FROM support_tickets WHERE id = $1`, [t.id]);
      const res = await post(`/${t.id}/replies`, { message: 'One more note', close: true });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('closed');
      const [second] = await db.query(`SELECT closed_at FROM support_tickets WHERE id = $1`, [
        t.id,
      ]);
      expect((second.closed_at as Date).getTime()).toBe((first.closed_at as Date).getTime());
      expect(await auditCount('support.replied', t.reference, 1)).toBe(1);
      expect(await auditCount('support.closed', t.reference, 1)).toBe(1);

      // A request closed more than 30 days ago: closing by reply starts the 30 days again, so
      // the link in the e-mail works.
      const old = await made('reclose-old@gmail.com');
      await db.query(
        `UPDATE support_tickets SET status = 'closed', closed_at = now() - interval '31 days' WHERE id = $1`,
        [old.id],
      );
      const again = await post(`/${old.id}/replies`, {
        message: 'Sorry for the wait',
        close: true,
      });
      expect(again.status).toBe(200);
      const [fresh] = await db.query(`SELECT closed_at FROM support_tickets WHERE id = $1`, [
        old.id,
      ]);
      expect(Date.now() - (fresh.closed_at as Date).getTime()).toBeLessThan(60_000);
      const thread = await api().get(`/api/v1/support/by-token/${lastLinkToken()}`);
      expect(thread.status).toBe(200);
      expect(thread.body.status).toBe('closed');
    });

    it('TC-M1-162 a link changed by another send while an e-mail goes out is reported, not lost', async () => {
      // A reply: while its e-mail is being sent, another send rotates the link (simulated by
      // writing a different hash). The reply's link was never stored, so staff are told to resend.
      const t = await made('race-reply@gmail.com');
      const realSend = email.send.bind(email);
      const rotateWhileSending = async (message: Parameters<typeof email.send>[0]) => {
        await db.query(`UPDATE support_tickets SET access_token_hash = $1 WHERE id = $2`, [
          `concurrent-${t.id}`,
          t.id,
        ]);
        return realSend(message);
      };
      const spy = jest.spyOn(email, 'send').mockImplementationOnce(rotateWhileSending);
      try {
        const res = await post(`/${t.id}/replies`, { message: 'Racing reply' });
        expect(res.status).toBe(200);
        expect(res.body.lastEmailError).toBe(
          'E-mail sent but the link could not be saved; resend it',
        );
      } finally {
        spy.mockRestore();
      }
      const [row] = await db.query(`SELECT access_token_hash FROM support_tickets WHERE id = $1`, [
        t.id,
      ]);
      // The newer link (the other send's) is kept; this e-mail's link does not work.
      expect(row.access_token_hash).toBe(`concurrent-${t.id}`);
      expect((await api().get(`/api/v1/support/by-token/${lastLinkToken()}`)).status).toBe(404);

      // A resend fixes it: its link is stored and the error cleared.
      const resent = await post(`/${t.id}/resend-email`);
      expect(resent.body.lastEmailError).toBeNull();
      expect((await api().get(`/api/v1/support/by-token/${lastLinkToken()}`)).status).toBe(200);

      // A resend in the same race is reported the same way.
      const spy2 = jest.spyOn(email, 'send').mockImplementationOnce(rotateWhileSending);
      try {
        const res = await post(`/${t.id}/resend-email`);
        expect(res.body.lastEmailError).toBe(
          'E-mail sent but the link could not be saved; resend it',
        );
      } finally {
        spy2.mockRestore();
      }
    });
  });

  describe('private page', () => {
    it('TC-M1-134 the support page is served at /support with no inline script (CSP from helmet)', async () => {
      const page = await api().get('/support/');
      expect(page.status).toBe(200);
      expect(page.headers['content-type']).toContain('text/html');
      expect(page.text).toContain('support.js');
      expect(page.text).toMatch(/<meta name="referrer" content="no-referrer"/);
      expect(page.text).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/);
      expect(page.text).not.toMatch(/\sstyle=|\sonclick=/);
      expect(page.headers['content-security-policy']).toContain("script-src 'self'");
      const script = await api().get('/support/support.js');
      expect(script.status).toBe(200);
      expect(script.text).not.toContain('innerHTML');
      const css = await api().get('/support/support.css');
      expect(css.status).toBe(200);
      expect(css.headers['content-type']).toContain('text/css');
    });
  });
});
