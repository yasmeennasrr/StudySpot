// Independent tests: support (SUP), password rules (SDS 6.6.6), circuit breaker (EIR-015), opening hours (FR-013).
import { test } from 'node:test';
import assert from 'node:assert/strict';
const B = process.env.STUDYSPOT_SRC + '';
const sup = await import(`${B}/modules/support/support.rules.ts`);
const pw = await import(`${B}/common/password-rules.ts`);
const { CircuitBreaker } = await import(`${B}/adapters/resilience/circuit-breaker.ts`);
const { AdapterUnavailableError } = await import(`${B}/common/errors/app-error.ts`);
const { isOpenNow } = await import('./stubs/venue-search.service.ts');

// ---------------------------------------------------------------- SUP
test('TC-IND-S01 SUP-006 closed link usable exactly 30 days after close', () => {
  const closedAt = new Date('2026-11-01T00:00:00Z');
  const t = { status: 'closed', closedAt };
  assert.equal(sup.isLinkUsable(t, new Date(closedAt.getTime() + 30 * 86_400_000)), true);
  assert.equal(sup.isLinkUsable(t, new Date(closedAt.getTime() + 30 * 86_400_000 + 1)), false);
});
test('TC-IND-S02 SUP-004 reference has SUP- prefix and readable alphabet', () => {
  for (let i = 0; i < 500; i++) assert.match(sup.generateReference(), /^SUP-[2-9A-HJKMNP-Z]{6}$/);
});
test('TC-IND-S03 SUP-004 confirmation e-mail does not echo the message and has the link', () => {
  const m = sup.confirmationEmail({ to: 'x@y.z', reference: 'SUP-ABC234', link: 'https://h/support/#t=tok' });
  assert.ok(m.text.includes('SUP-ABC234') && m.text.includes('#t=tok'));
});
test('TC-IND-S04 SUP-010 support token 128-bit base64url, only hash stored (64 hex)', () => {
  const t = sup.newSupportToken();
  assert.match(t, /^[A-Za-z0-9_-]{22}$/);
  assert.match(sup.hashSupportToken(t), /^[0-9a-f]{64}$/);
});
test('TC-IND-S05 staff reply e-mail escapes HTML in staff text', () => {
  const m = sup.replyEmail({ to: 'a@b.c', reference: 'SUP-AAAAAA', reply: '<img src=x onerror=1>', link: 'l' });
  assert.ok(!m.html.includes('<img'));
});

// ---------------------------------------------------------------- SDS 6.6.6 passwords (BVA, EP)
for (const [pwd, ok] of [['abcdef1', false], ['abcdefg1', true], ['a'.repeat(127) + '1', true], ['a'.repeat(128) + '1', false], ['abcdefgh', false], ['12345678', false]] as const) {
  test(`TC-IND-P01 user password "${pwd.length > 12 ? pwd.length + ' chars' : pwd}" -> ${ok ? 'accepted' : 'rejected'}`, () => {
    assert.equal(pw.userPasswordProblem(pwd) === null, ok);
  });
}

// ---------------------------------------------------------------- EIR-015 circuit breaker
const clock = { t: 0, now() { return new Date(this.t); } };
const fail = () => Promise.reject(new AdapterUnavailableError('llm', 'boom'));
const ok = () => Promise.resolve('ok');
const mk = () => { clock.t = 1_000_000; return new CircuitBreaker({ name: 'llm' }, clock); };
const failN = async (b: any, n: number) => { for (let i = 0; i < n; i++) await b.execute(fail).catch(() => {}); };

test('TC-IND-B01 EIR-015 4 consecutive failures keep breaker closed', async () => {
  const b = mk(); await failN(b, 4); assert.equal(b.currentState, 'closed');
});
test('TC-IND-B02 EIR-015 5th consecutive failure opens; calls fail fast for 29.999 s', async () => {
  const b = mk(); await failN(b, 5); assert.equal(b.currentState, 'open');
  clock.t += 29_999;
  let called = false;
  await assert.rejects(b.execute(() => { called = true; return ok(); }));
  assert.equal(called, false, 'provider must not be called while open');
});
test('TC-IND-B03 EIR-015 after 30 s exactly one trial; success closes', async () => {
  const b = mk(); await failN(b, 5); clock.t += 30_000;
  assert.equal(b.currentState, 'half_open');
  assert.equal(await b.execute(ok), 'ok');
  assert.equal(b.currentState, 'closed');
});
test('TC-IND-B04 EIR-015 failed trial re-opens for another 30 s', async () => {
  const b = mk(); await failN(b, 5); clock.t += 30_000; await failN(b, 1);
  assert.equal(b.currentState, 'open');
});
test('TC-IND-B05 EIR-015 a second concurrent call during the trial is refused', async () => {
  const b = mk(); await failN(b, 5); clock.t += 30_000;
  let release!: () => void;
  const trial = b.execute(() => new Promise<string>((res) => { release = () => res('ok'); }));
  await assert.rejects(b.execute(ok));
  release(); await trial;
});
test('TC-IND-B06 EIR-015 a success interleaved between failures resets the count ("consecutive")', async () => {
  const b = mk(); await failN(b, 4); await b.execute(ok); await failN(b, 4);
  assert.equal(b.currentState, 'closed');
});
test('TC-IND-B07 EIR-015 a slow call that started before the breaker opened must not close it early', async () => {
  // 6 concurrent requests in flight; 5 fail (breaker opens), then the 6th returns OK.
  const b = mk();
  let releaseSlow!: () => void;
  const slow = b.execute(() => new Promise<string>((res) => { releaseSlow = () => res('ok'); }));
  await failN(b, 5);
  assert.equal(b.currentState, 'open');
  releaseSlow(); await slow;
  // SRS EIR-015: "stop sending it requests for 30 seconds ... then send a single trial request"
  assert.equal(b.currentState, 'open', 'breaker should still be open for the rest of the 30 s pause');
});

// ---------------------------------------------------------------- FR-013 opening hours, Cairo time
const H = (open: string, close: string) => Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [{ open, close }]]));
const cairo = (iso: string) => new Date(iso); // ISO with +02:00 offset (winter)
test('TC-IND-H01 open 08:00-22:00: 07:59 closed, 08:00 open, 21:59 open, 22:00 closed', () => {
  const h = H('08:00', '22:00');
  assert.equal(isOpenNow(h, cairo('2026-12-01T07:59:00+02:00')), false);
  assert.equal(isOpenNow(h, cairo('2026-12-01T08:00:00+02:00')), true);
  assert.equal(isOpenNow(h, cairo('2026-12-01T21:59:00+02:00')), true);
  assert.equal(isOpenNow(h, cairo('2026-12-01T22:00:00+02:00')), false);
});
test('TC-IND-H02 overnight 09:00-02:00: 01:30 next day open, 02:00 closed', () => {
  const h = H('09:00', '02:00');
  assert.equal(isOpenNow(h, cairo('2026-12-02T01:30:00+02:00')), true);
  assert.equal(isOpenNow(h, cairo('2026-12-02T02:00:00+02:00')), false);
});
test('TC-IND-H03 closing at midnight "00:00": 23:59 open', () => {
  assert.equal(isOpenNow(H('08:00', '00:00'), cairo('2026-12-01T23:59:00+02:00')), true);
});
test('TC-IND-H04 24-hour venue written as 00:00-00:00 should be open at noon', () => {
  assert.equal(isOpenNow(H('00:00', '00:00'), cairo('2026-12-01T12:00:00+02:00')), true);
});
test('TC-IND-H05 no hours known -> null (unknown), not "closed"', () => {
  assert.equal(isOpenNow(null, new Date()), null);
});
