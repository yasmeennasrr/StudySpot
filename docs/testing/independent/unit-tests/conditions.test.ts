// Independent black-box tests derived from SRS v0.7 §3.9 and SDS v0.5 §6.6.1–6.6.3.
// They exercise the team's real code (condition-rules.ts, condition-resolver.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
const SRC = process.env.STUDYSPOT_SRC + '/modules/conditions';
const rules = await import(`${SRC}/condition-rules.ts`);
const { ConditionResolver } = await import(`${SRC}/condition-resolver.ts`);

const NOW = new Date('2026-12-01T12:00:00Z'); // Tuesday 14:00 Cairo
const min = (m: number) => new Date(NOW.getTime() - m * 60_000);
const LIMITS = (type: string) => ({
  freshnessMinutes: type === 'wifi' ? 360 : 60,
  lastKnownMaxHours: 24,
  historicalMinRecords: 3,
});
let n = 0;
const rec = (type: string, value: number, ageMin: number, source = 'in_app_survey', userId: string | null = `u${++n}`) => ({
  id: `r${n}`, conditionType: type, value, sourceType: source, recordedAt: min(ageMin), userId,
});
const resolve = (type: string, records: any[], presentCount = 0, sizeClass = 'medium') =>
  new ConditionResolver().resolve({
    type, at: NOW,
    records: [...records].sort((a, b) => b.recordedAt - a.recordedAt),
    presentCount, sizeClass, limits: LIMITS(type),
  });

// ---------------------------------------------------------------- RT-020 thresholds (BVA)
const SRS_RT020: Record<string, [number, number | null][]> = {
  // SRS RT-020: Small (Low 1-2, Moderate 3-4, High 5+)
  small: [[0, null], [1, 1], [2, 1], [3, 2], [4, 2], [5, 3], [6, 3]],
  // Medium (Low 1-4, Moderate 5-9, High 10+)
  medium: [[0, null], [1, 1], [4, 1], [5, 2], [9, 2], [10, 3]],
  // Large (Low 1-7, Moderate 8-15, High 16+)
  large: [[0, null], [1, 1], [7, 1], [8, 2], [15, 2], [16, 3]],
};
for (const [size, cases] of Object.entries(SRS_RT020)) {
  for (const [count, expected] of cases) {
    test(`TC-IND-C01 RT-020 ${size} venue, ${count} present users -> ${expected ?? 'no input'}`, () => {
      assert.equal(rules.crowdLevelFromCount(count, size), expected);
    });
  }
}

// ---------------------------------------------------------------- RT-001 / RT-003 freshness boundaries
for (const [type, limit] of [['crowd', 60], ['noise', 60], ['wifi', 360]] as const) {
  test(`TC-IND-C02 RT-001 ${type}: input ${limit - 1} min old is Current`, () => {
    assert.equal(resolve(type, [rec(type, 2, limit - 1)]).status, 'current');
  });
  test(`TC-IND-C03 RT-001 ${type}: input exactly ${limit} min old is Current (within limit)`, () => {
    assert.equal(resolve(type, [rec(type, 2, limit)]).status, 'current');
  });
  test(`TC-IND-C04 RT-003 ${type}: input ${limit + 1} min old is "X hours ago"`, () => {
    const v = resolve(type, [rec(type, 2, limit + 1)]);
    assert.equal(v.status, 'hours_ago');
    assert.ok(v.newestInputAt, 'RT-004: time of newest input returned');
  });
}

// ---------------------------------------------------------------- RT-016 / RT-017 24h boundary
test('TC-IND-C05 RT-016 input 23h59 old -> hours_ago', () => {
  assert.equal(resolve('noise', [rec('noise', 1, 24 * 60 - 1)]).status, 'hours_ago');
});
test('TC-IND-C06 RT-016 input exactly 24h00 old -> hours_ago ("not older than 24 hours")', () => {
  assert.equal(resolve('noise', [rec('noise', 1, 24 * 60)]).status, 'hours_ago');
});
test('TC-IND-C07 RT-017 input 24h01 old -> historical estimate, no timestamp', () => {
  const v = resolve('noise', [rec('noise', 1, 24 * 60 + 1)]);
  assert.equal(v.status, 'historical');
  assert.equal(v.newestInputAt, null);
});
test('TC-IND-C08 RT-018/FR-021 no record at all -> unavailable with no level', () => {
  const v = resolve('wifi', []);
  assert.equal(v.status, 'unavailable');
  assert.equal(v.level, null);
});

// ---------------------------------------------------------------- RT-009 combination (SDS 6.6.1)
test('TC-IND-C09 RT-009 present=High(10 users, medium) + survey Low -> High (higher of two)', () => {
  const v = resolve('crowd', [rec('crowd', 1, 5)], 10);
  assert.equal(v.level, 3);
  assert.ok(v.basedOn.includes('present_users') && v.basedOn.includes('surveys'), 'RT-012 inputs named');
});
test('TC-IND-C10 RT-009 present=Low(1 user) + survey High -> High (survey can raise)', () => {
  assert.equal(resolve('crowd', [rec('crowd', 3, 5)], 1).level, 3);
});
test('TC-IND-C11 RT-009 present users only, no survey -> Current from present users', () => {
  const v = resolve('crowd', [], 5);
  assert.deepEqual([v.status, v.level], ['current', 2]);
});

// ---------------------------------------------------------------- SDS 6.6.2 weighted noise
test('TC-IND-C12 SDS 6.6.2 worked example: 1 Quiet audio + 2 Noisy surveys = Moderate', () => {
  const v = resolve('noise', [rec('noise', 1, 3, 'audio_analysis', null), rec('noise', 3, 4), rec('noise', 3, 5)]);
  assert.equal(v.level, 2);
});
test('TC-IND-C13 SDS 6.6.2 rounding half up: Quiet + Moderate survey (1.5) -> Moderate', () => {
  assert.equal(resolve('noise', [rec('noise', 1, 3), rec('noise', 2, 4)]).level, 2);
});
test('TC-IND-C14 SDS 6.6.1 newest answer per user only: same user Very crowded then Not crowded -> Low', () => {
  const v = resolve('crowd', [rec('crowd', 3, 30, 'in_app_survey', 'same'), rec('crowd', 1, 2, 'in_app_survey', 'same')]);
  assert.equal(v.level, 1);
});
test('TC-IND-C15 RT-015 audio never feeds crowd', () => {
  assert.equal(rules.usableFor('crowd', 'audio_analysis'), false);
  assert.equal(rules.usableFor('noise', 'audio_analysis'), true);
});

// ---------------------------------------------------------------- USE-004 / RT-011
test('TC-IND-C16 USE-004 crowd and noise always flagged as estimates; current Wi-Fi is not', () => {
  assert.equal(resolve('crowd', [rec('crowd', 2, 5)]).isEstimate, true);
  assert.equal(resolve('noise', [rec('noise', 2, 5)]).isEstimate, true);
  assert.equal(resolve('wifi', [rec('wifi', 2, 5)]).isEstimate, false);
});
test('TC-IND-C17 RT-011 crowd value exposes no head-count field', () => {
  const v = resolve('crowd', [], 7);
  const json = JSON.stringify(v);
  assert.ok(!/count|people|users\b/i.test(Object.keys(v).join(',')), json);
  assert.ok(!json.includes('7'), `value must not leak the count: ${json}`);
});

// ---------------------------------------------------------------- SDS 6.6.3 historical estimate
test('TC-IND-C18 SDS 6.6.3 median between two levels -> higher level', () => {
  // two records two days old: Quiet and Noisy -> median between -> Noisy
  const v = resolve('noise', [rec('noise', 1, 48 * 60), rec('noise', 3, 49 * 60)]);
  assert.deepEqual([v.status, v.level], ['historical', 3]);
});
test('TC-IND-C19 SDS 6.6.3 same weekday+hour set preferred when it has >= 3 records', () => {
  const week = 7 * 24 * 60;
  const records = [
    rec('wifi', 3, week), rec('wifi', 3, 2 * week), rec('wifi', 3, 3 * week), // same Tue 14:xx -> Good
    rec('wifi', 1, 3 * 24 * 60), rec('wifi', 1, 4 * 24 * 60), rec('wifi', 1, 5 * 24 * 60), rec('wifi', 1, 6 * 24 * 60),
  ];
  assert.equal(resolve('wifi', records).level, 3);
});
test('TC-IND-C20 SDS 6.6.3 Friday/Saturday are the weekend in Cairo', () => {
  assert.equal(rules.isWeekend(5), true);
  assert.equal(rules.isWeekend(6), true);
  assert.equal(rules.isWeekend(0), false);
});
test('TC-IND-C21 SDS 6.6.3 weekday/hour use Africa/Cairo time (incl. DST in summer)', () => {
  // 2026-07-10 is a Friday; 21:30Z is 00:30 Saturday in Cairo (UTC+3 summer time)
  const t = rules.cairoTime(new Date('2026-07-10T21:30:00Z'));
  assert.deepEqual([t.weekday, t.hour], [6, 0]);
});
