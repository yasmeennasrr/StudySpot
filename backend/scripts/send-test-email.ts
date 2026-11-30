/**
 * Sends one test e-mail through the configured provider (Brevo, else SendGrid), reading the
 * keys from backend/.env. Never prints a key.
 *   npx ts-node scripts/send-test-email.ts you@example.com
 */
import 'dotenv/config';
import {
  BrevoEmailAdapter,
  SendGridEmailAdapter,
} from '../src/adapters/email/email-adapter.module';

async function main(): Promise<void> {
  const to = process.argv[2];
  if (!to) throw new Error('Usage: npx ts-node scripts/send-test-email.ts <to-address>');
  const read = (name: string) => (process.env[name] ?? '').trim();
  const brevo = [read('BREVO_API_KEY'), read('BREVO_FROM_EMAIL')];
  const sendgrid = [read('SENDGRID_API_KEY'), read('SENDGRID_FROM_EMAIL')];
  const [name, adapter] =
    brevo[0] && brevo[1]
      ? ['Brevo', new BrevoEmailAdapter(brevo[0], brevo[1])]
      : sendgrid[0] && sendgrid[1]
        ? ['SendGrid', new SendGridEmailAdapter(sendgrid[0], sendgrid[1])]
        : [null, null];
  if (!adapter) {
    throw new Error(
      'Set BREVO_API_KEY and BREVO_FROM_EMAIL (or the SendGrid pair) in backend/.env',
    );
  }
  console.log(
    `Sending through ${name} from ${name === 'Brevo' ? brevo[1] : sendgrid[1]} to ${to} ...`,
  );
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
