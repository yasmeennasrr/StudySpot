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
      const res = await create({ replyEmail: 'real@gmail.com' });
      expect(res.status).toBe(201);
      const last = email.sent[email.sent.length - 1];
      expect(last.to).toBe('real@gmail.com');
      expect(last.text).toContain(res.body.reference);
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
      const res = await create({ replyEmail: 'plain@gmail.com' });
      spy.mockRestore();
      expect(res.status).toBe(201);
      expect(Object.keys(res.body)).toEqual(['reference']);
      const row = await ticketRow(res.body.reference);
      expect(row.last_email_error).toBe('E-mail could not be sent (unexpected error)');
    });

    it('TC-M1-121 the request limits per client: creating and replying through a link', async () => {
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
      const retried = await create({ replyEmail: 'retry2@gmail.com' });
      expect(ref).toHaveBeenCalledTimes(2);
      ref.mockRestore();
      expect(retried.status).toBe(201);
      expect(retried.body.reference).not.toBe(first.reference);
      expect(retried.body.reference).toMatch(REFERENCE);

      // A token-hash clash is a different constraint: it is not retried.
      const tok = jest.spyOn(rules, 'newSupportToken').mockReturnValue(first.token);
      const clash = await create({ replyEmail: 'retry3@gmail.com' });
      expect(tok).toHaveBeenCalledTimes(1);
      tok.mockRestore();
      expect(clash.status).toBe(500);
      const [{ n }] = await db.query(
        `SELECT count(*)::int AS n FROM support_tickets WHERE reply_email = 'retry3@gmail.com'`,
      );
      expect(n).toBe(0);
    });
  });
});
