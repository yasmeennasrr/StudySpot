import { Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AdapterUnavailableError } from '../../common/errors/app-error';
import { EMAIL, type EmailMessage, type IEmail } from '../../contracts';

const SENDGRID_URL = 'https://api.sendgrid.com/v3/mail/send';
const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

/**
 * Sends e-mail through the SendGrid v3 API (PB-26, EIR-013). Used when SENDGRID_API_KEY
 * and SENDGRID_FROM_EMAIL are both set. It never retries: any failure (timeout, network,
 * HTTP error) becomes AdapterUnavailableError, and Rewards records it and lets the
 * Scheduler retry (SDS 5.1, 6.6.9). Click tracking is off so SendGrid never rewrites
 * the Activate link (the token is in the link's #fragment).
 */
export class SendGridEmailAdapter implements IEmail {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly timeoutMs = 10_000,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    const content = [{ type: 'text/plain', value: message.text }];
    if (message.html) content.push({ type: 'text/html', value: message.html });
    let response: Response;
    try {
      response = await this.fetchFn(SENDGRID_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: message.to }] }],
          from: { email: this.from, name: 'StudySpot' },
          subject: message.subject,
          content,
          tracking_settings: { click_tracking: { enable: false, enable_text: false } },
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const reason =
        err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'network error';
      throw new AdapterUnavailableError('email', reason);
    }
    if (!response.ok) {
      // The body may echo the address; only the status is kept.
      throw new AdapterUnavailableError('email', `SendGrid answered HTTP ${response.status}`);
    }
  }
}

/**
 * Sends e-mail through the Brevo transactional API (EIR-013). Used when BREVO_API_KEY and
 * BREVO_FROM_EMAIL are both set; Brevo wins over SendGrid when both are configured. Same
 * contract as SendGrid: no retries, and every failure becomes AdapterUnavailableError.
 */
export class BrevoEmailAdapter implements IEmail {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    private readonly timeoutMs = 10_000,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    const body: Record<string, unknown> = {
      sender: { email: this.from, name: 'StudySpot' },
      to: [{ email: message.to }],
      subject: message.subject,
      textContent: message.text,
    };
    if (message.html) body.htmlContent = message.html;
    let response: Response;
    try {
      response = await this.fetchFn(BREVO_URL, {
        method: 'POST',
        headers: {
          'api-key': this.apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const reason =
        err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'network error';
      throw new AdapterUnavailableError('email', reason);
    }
    if (!response.ok) {
      // The body may echo the address; only the status is kept.
      throw new AdapterUnavailableError('email', `Brevo answered HTTP ${response.status}`);
    }
  }
}

/**
 * Records e-mails in memory instead of sending them: used in tests and whenever no
 * provider is configured (local development). Tests read `sent`, and call `failNext(n)`
 * to make the next n sends fail like a provider outage.
 */
@Injectable()
export class FakeEmailAdapter implements IEmail {
  private readonly logger = new Logger('EmailAdapter');
  readonly sent: EmailMessage[] = [];
  private failures = 0;

  failNext(times = 1): void {
    this.failures = times;
  }

  async send(message: EmailMessage): Promise<void> {
    if (this.failures > 0) {
      this.failures -= 1;
      throw new AdapterUnavailableError('email', 'fake outage');
    }
    this.sent.push(message);
    this.logger.log({ subject: message.subject }, 'Fake e-mail recorded (not sent)');
  }
}

/** E-mail adapter. Provides IEmail: Brevo, else SendGrid, when configured; otherwise the fake. */
@Module({
  providers: [
    {
      provide: EMAIL,
      inject: [ConfigService],
      useFactory: (config: ConfigService): IEmail => {
        const read = (name: string) => String(config.get(name, '') ?? '').trim();
        const logger = new Logger('EmailAdapter');
        const brevoKey = read('BREVO_API_KEY');
        const brevoFrom = read('BREVO_FROM_EMAIL');
        if (brevoKey && brevoFrom) return new BrevoEmailAdapter(brevoKey, brevoFrom);
        if (brevoKey || brevoFrom) {
          logger.warn('Set both BREVO_API_KEY and BREVO_FROM_EMAIL to send through Brevo');
        }
        const key = read('SENDGRID_API_KEY');
        const from = read('SENDGRID_FROM_EMAIL');
        if (key && from) return new SendGridEmailAdapter(key, from);
        if (key || from) {
          logger.warn('Set both SENDGRID_API_KEY and SENDGRID_FROM_EMAIL to send through SendGrid');
        }
        return new FakeEmailAdapter();
      },
    },
  ],
  exports: [EMAIL],
})
export class EmailAdapterModule {}
