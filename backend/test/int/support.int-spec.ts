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

  /** Inserts a ticket directly; the reference and token hash default to unique values. */
  let seq = 0;
  const seedTicket = async (over: { reference?: string; tokenHash?: string } = {}) => {
    seq += 1;
    const rows = await db.query(
      `INSERT INTO support_tickets (reference, topic, account_email, reply_email, status,
         access_token_hash, last_message_at)
       VALUES ($1, 'other', 'a@studyspot.test', 'a@studyspot.test', 'open', $2, now())
       RETURNING id`,
      [over.reference ?? `SUP-T${String(seq).padStart(5, '0')}`, over.tokenHash ?? `hash-${seq}`],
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
});
