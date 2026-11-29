import type { ConfigService } from '@nestjs/config';
import type { DataSource, Repository } from 'typeorm';
import { AppError } from '../../src/common/errors/app-error';
import type { IPresence, ISurvey, StoredSurvey } from '../../src/contracts';
import type { ReceiptCodeEntity } from '../../src/db/entities';
import { FakeClock } from '../../src/modules/clock/fake-clock';
import {
  ReceiptCodesService,
  receiptCodesPerMinute,
} from '../../src/modules/qr-codes/receipt-codes.service';

const TOKEN = 'Ttlxqp33Biw9KueFMBighA';
const USER = '00000000-0000-4000-8000-000000000001';
const VENUE = '6f1c2a10-0000-4000-8000-000000000002';

const stored: StoredSurvey = {
  id: '5a000000-0000-4000-8000-000000000001',
  venueId: VENUE,
  userId: USER,
  source: 'qr',
  answers: { crowd: 'not_crowded' },
  submittedAt: '2026-11-28T08:00:00.000Z',
  pointsAwarded: 10,
  noPointsReason: null,
};

/** A DataSource whose only behaviour is the receipt_codes UPDATEs the service sends. */
function setup(opts: { submit: ISurvey['submit']; linkFails?: boolean }) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes(`SET status = 'used'`)) return [[{ venue_id: VENUE }], 1];
      if (sql.includes('SET survey_id') && opts.linkFails) throw new Error('connection lost');
      return [[], 1];
    }),
  };
  const surveys = { submit: jest.fn(opts.submit), purgeExpired: jest.fn() } as unknown as ISurvey;
  const presence = { recordReceiptScan: jest.fn() } as unknown as IPresence;
  const env = { get: () => 'https://studyspot.example/' } as unknown as ConfigService;
  const service = new ReceiptCodesService(
    surveys,
    presence,
    new FakeClock('2026-11-28T10:00:00+02:00'),
    {} as Repository<ReceiptCodeEntity>,
    db as unknown as DataSource,
    env,
  );
  return { service, queries, surveys };
}

describe('ReceiptCodesService failure handling (PB-23)', () => {
  afterEach(() => {
    delete process.env.RECEIPT_CODES_PER_MINUTE;
  });

  it('TC-M6-73 if storing the survey fails after the code is reserved, the code is released for a retry in the window; if only the link fails, the stored survey stands and the code stays used', async () => {
    // 1. Surveys refuses (e.g. the venue closed this second): the code goes back to scanned.
    const failing = setup({
      submit: async () => {
        throw AppError.notFound('This study location was not found.');
      },
    });
    await expect(failing.service.submitSurvey(TOKEN, USER, { crowd: 'not_crowded' })).rejects.toThrow(
      'This study location was not found.',
    );
    const release = failing.queries.find((q) => q.sql.includes(`SET status = 'scanned'`));
    expect(release).toBeDefined();
    // Only a reservation with no survey is released: never a code that has one.
    expect(release!.sql).toContain(`status = 'used' AND survey_id IS NULL`);
    expect(release!.params).toEqual([TOKEN]);

    // 2. Survey stored, then the link UPDATE fails: no release, the survey is returned.
    const linkFails = setup({ submit: async () => stored, linkFails: true });
    await expect(linkFails.service.submitSurvey(TOKEN, USER, { crowd: 'not_crowded' })).resolves.toEqual(stored);
    expect(linkFails.queries.some((q) => q.sql.includes(`SET status = 'scanned'`))).toBe(false);

    // 3. Empty answers never touch the code (QR-011), and the source is always 'qr'.
    const ok = setup({ submit: async () => stored });
    await expect(ok.service.submitSurvey(TOKEN, USER, {})).rejects.toThrow('Answer at least one');
    expect(ok.queries).toHaveLength(0);
    await ok.service.submitSurvey(TOKEN, USER, { noise: 'quiet' });
    expect(ok.surveys.submit).toHaveBeenCalledWith({
      userId: USER,
      venueId: VENUE,
      source: 'qr',
      answers: { noise: 'quiet' },
    });
    expect(ok.service.linkFor(TOKEN)).toBe(`https://studyspot.example/receipt/${TOKEN}`);

    // The per-minute limit (SEC-013) is 10 unless configured; nonsense falls back to 10.
    expect(receiptCodesPerMinute()).toBe(10);
    process.env.RECEIPT_CODES_PER_MINUTE = '25';
    expect(receiptCodesPerMinute()).toBe(25);
    process.env.RECEIPT_CODES_PER_MINUTE = 'lots';
    expect(receiptCodesPerMinute()).toBe(10);
  });
});
