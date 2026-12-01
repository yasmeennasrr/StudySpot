/**
 * Sends one test e-mail through Brevo, reading credentials from backend/.env. Never prints a key.
 *   npx ts-node scripts/send-test-email.ts you@example.com
 */
import 'dotenv/config';
import { BrevoEmailAdapter } from '../src/adapters/email/email-adapter.module';

async function main(): Promise<void> {
  const to = process.argv[2];
  if (!to) throw new Error('Usage: npx ts-node scripts/send-test-email.ts <to-address>');
  const read = (name: string) => (process.env[name] ?? '').trim();
  const brevo = [read('BREVO_API_KEY'), read('BREVO_FROM_EMAIL')];
  if (!brevo[0] || !brevo[1]) {
    throw new Error('Set BREVO_API_KEY and BREVO_FROM_EMAIL in backend/.env');
  }
  const adapter = new BrevoEmailAdapter(brevo[0], brevo[1]);
  console.log(`Sending through Brevo from ${brevo[1]} to ${to} ...`);
  await adapter.send({
    to,
    subject: 'StudySpot test e-mail',
    text: 'This is a test from the StudySpot backend. If you can read it, e-mail works.',
    html: '<p>This is a test from the StudySpot backend. If you can read it, <b>e-mail works</b>.</p>',
  });
  console.log('Accepted by the provider. Check the inbox (and the spam folder).');
}

main().catch((err: unknown) => {
  const reason = (err as { reason?: string }).reason;
  console.error(`Failed: ${reason ?? (err instanceof Error ? err.message : String(err))}`);
  process.exit(1);
});
