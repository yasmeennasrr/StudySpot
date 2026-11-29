/**
 * Integration test for support tickets on a real PostgreSQL database (design 2026-11-29).
 * Later support tasks add their tests to the describe block below.
 * Uses the studyspot_test database (see ./test-database.ts); its schema is wiped.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../../src/db/typeorm.options';
import { TEST_DATABASE_URL } from './test-database';

process.env.NODE_ENV = 'test';
process.env.SCHEDULER_ENABLED = 'false';
process.env.THROTTLE_LIMIT = '10000';
process.env.STAFF_SIGNIN_LIMIT = '100';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? TEST_DATABASE_URL;

describe('Support tickets on a real database (integration)', () => {
  let app: INestApplication;
  let db: DataSource;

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
});
