// Independent tests for SRS §3.11 (RWD), SEC-012 and SDS 6.6.7 / 6.6.9, on the team's real rewards.rules.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const r = await import(process.env.STUDYSPOT_SRC + '/modules/rewards/rewards.rules.ts');

const P = { crowd: 10, noise: 10, wifi: 10 };
test('TC-IND-R01 RWD-002 one category answered = 10 points', () => {
  assert.equal(r.pointsForAnswers({ crowd: 'not_crowded' }, P), 10);
});
test('TC-IND-R02 RWD-002 all three categories = 30 points', () => {
  assert.equal(r.pointsForAnswers({ crowd: 'very_crowded', noise: 'quiet', wifi: 'good' }, P), 30);
});
test('TC-IND-R03 CON-008 skipped questions earn nothing', () => {
  assert.equal(r.pointsForAnswers({}, P), 0);
});
test('TC-IND-R04 CON-004 Wi-Fi "did not use it" earns no Wi-Fi points', () => {
  assert.equal(r.pointsForAnswers({ wifi: 'not_used' }, P), 0);
});
for (const [earned, survey, expected] of [[0, 30, 30], [70, 30, 30], [80, 30, 20], [90, 10, 10], [99, 30, 1], [100, 10, 0], [130, 10, 0]]) {
  test(`TC-IND-R05 RWD-016 daily cap 100: already ${earned}, survey worth ${survey} -> ${expected}`, () => {
    assert.equal(r.applyDailyCap(survey, earned, 100), expected);
  });
}
test('TC-IND-R06 RWD-018 activated coupon: active at 4:59.999, expired at exactly 5:00', () => {
  const at = new Date('2026-12-01T10:00:00Z');
  const c = { status: 'active', activatedAt: at };
  assert.equal(r.effectiveStatus(c, new Date(at.getTime() + 5 * 60_000 - 1)), 'active');
  assert.equal(r.effectiveStatus(c, new Date(at.getTime() + 5 * 60_000)), 'expired');
});
test('TC-IND-R07 RWD-017 issued coupon stays issued (timer starts only at activation)', () => {
  assert.equal(r.effectiveStatus({ status: 'issued', activatedAt: null }, new Date('2030-01-01')), 'issued');
});
test('TC-IND-R08 SEC-012 / SDS 6.6.7 coupon code form XXXX-XXXX, no 0 O 1 I', () => {
  for (let i = 0; i < 2000; i++) {
    const code = r.generateCouponCode();
    assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  }
});
test('TC-IND-R09 SEC-012 coupon codes are not trivially repeated (10k draws, no duplicate)', () => {
  const s = new Set<string>();
  for (let i = 0; i < 10_000; i++) s.add(r.generateCouponCode());
  assert.equal(s.size, 10_000);
});
test('TC-IND-R10 SDS 6.6.7 activation token = 128 bits base64url (22 chars)', () => {
  const t = r.newActivationToken();
  assert.match(t, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(r.isWellFormedToken(t), true);
  assert.equal(r.isWellFormedToken(t + 'A'), false);
});
test('TC-IND-R11 SDS 6.6.9 e-mail retries at +1, +5, +15, +60 min from first failure, then "failed"', () => {
  const first = new Date('2026-12-01T10:00:00Z');
  const at = (m: number) => new Date(first.getTime() + m * 60_000);
  let due: Date | null = null;
  const seen: number[] = [];
  let attempts = 1;
  let now = first;
  for (;;) {
    const res = r.afterEmailFailure(attempts, now, due);
    if (res.emailStatus === 'failed') break;
    due = res.nextEmailAttemptAt!;
    seen.push((due.getTime() - first.getTime()) / 60_000);
    now = due; attempts++;
  }
  assert.deepEqual(seen, [1, 5, 15, 60]);
  assert.equal(attempts, 5, 'first send + 4 retries');
  void at;
});
test('TC-IND-R12 RWD-014 coupon e-mail has reward, venue, code and Activate link; HTML escaped', () => {
  const m = r.couponEmail({ to: 'a@b.c', displayName: '<script>x</script>', reward: 'Free latte', venueName: 'Café & Co', code: 'K7QM-4TXD', link: 'https://x/coupon/#t=abc' });
  for (const s of ['Free latte', 'K7QM-4TXD', 'https://x/coupon/#t=abc']) assert.ok(m.text.includes(s));
  assert.ok(m.html.includes('Activate'));
  assert.ok(!m.html.includes('<script>'), 'display name must be escaped');
  assert.ok(m.html.includes('Café &amp; Co'));
});
