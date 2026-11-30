import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AdapterUnavailableError } from '../../src/common/errors/app-error';
import {
  BrevoEmailAdapter,
  EmailAdapterModule,
  FakeEmailAdapter,
  SendGridEmailAdapter,
} from '../../src/adapters/email/email-adapter.module';
import { EMAIL, type EmailMessage } from '../../src/contracts';

const MESSAGE: EmailMessage = {
  to: 'student@studyspot.test',
  subject: 'Your StudySpot support request',
  text: 'Plain text',
  html: '<p>HTML</p>',
};

function fakeFetch(response: Partial<Response> | Error) {
  return jest.fn(async () => {
    if (response instanceof Error) throw response;
    return { ok: true, status: 201, ...response } as Response;
  });
}

describe('Brevo e-mail adapter', () => {
  it('TC-M1-168 sends through the Brevo transactional API with the key header, text and HTML, and turns every failure into AdapterUnavailableError (EIR-013)', async () => {
    const ok = fakeFetch({ ok: true, status: 201 });
    await new BrevoEmailAdapter('xkeysib-key', 'support@studyspot.test', 10_000, ok).send(MESSAGE);
    expect(ok).toHaveBeenCalledTimes(1);
    const [url, init] = ok.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers['api-key']).toBe('xkeysib-key');
    expect(headers.Authorization).toBeUndefined();
    expect(JSON.parse(String(init.body))).toEqual({
      sender: { email: 'support@studyspot.test', name: 'StudySpot' },
      to: [{ email: 'student@studyspot.test' }],
      subject: 'Your StudySpot support request',
      textContent: 'Plain text',
      htmlContent: '<p>HTML</p>',
    });
    expect(init.signal).toBeDefined();

    // A text-only message sends no htmlContent.
    const textOnly = fakeFetch({ ok: true, status: 201 });
    await new BrevoEmailAdapter('xkeysib-key', 'support@studyspot.test', 10_000, textOnly).send({
      ...MESSAGE,
      html: undefined,
    });
    const [, textInit] = textOnly.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(textInit.body))).not.toHaveProperty('htmlContent');

    for (const [failure, reason] of [
      [{ ok: false, status: 401 }, 'Brevo answered HTTP 401'],
      [{ ok: false, status: 400 }, 'Brevo answered HTTP 400'],
      [Object.assign(new Error('aborted'), { name: 'TimeoutError' }), 'timeout'],
      [new TypeError('fetch failed'), 'network error'],
    ] as const) {
      const adapter = new BrevoEmailAdapter(
        'xkeysib-key',
        'support@studyspot.test',
        10_000,
        fakeFetch(failure),
      );
      const err = await adapter.send(MESSAGE).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AdapterUnavailableError);
      expect((err as AdapterUnavailableError).reason).toBe(reason);
      // Neither the address nor the key ends up in the error (it is logged).
      expect(String((err as Error).message)).not.toContain('student@');
      expect(String((err as Error).message)).not.toContain('xkeysib');
    }
  });

  it('TC-M1-169 picks Brevo when both Brevo values are set, else SendGrid when both of its values are set, else the fake (EIR-013)', async () => {
    const build = async (values: Record<string, string>) => {
      const moduleRef = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => values] }),
          EmailAdapterModule,
        ],
      }).compile();
      return moduleRef.get(EMAIL);
    };
    const brevo = { BREVO_API_KEY: 'xkeysib-key', BREVO_FROM_EMAIL: 'a@b.test' };
    const sendgrid = { SENDGRID_API_KEY: 'SG.key', SENDGRID_FROM_EMAIL: 'a@b.test' };
    expect(await build(brevo)).toBeInstanceOf(BrevoEmailAdapter);
    expect(await build({ ...brevo, ...sendgrid })).toBeInstanceOf(BrevoEmailAdapter);
    expect(await build({ BREVO_API_KEY: 'xkeysib-key', ...sendgrid })).toBeInstanceOf(
      SendGridEmailAdapter,
    );
    expect(await build({ BREVO_API_KEY: 'xkeysib-key' })).toBeInstanceOf(FakeEmailAdapter);
    expect(await build({ BREVO_FROM_EMAIL: '  a@b.test ', BREVO_API_KEY: '  ' })).toBeInstanceOf(
      FakeEmailAdapter,
    );
    expect(await build({})).toBeInstanceOf(FakeEmailAdapter);
  });
});
