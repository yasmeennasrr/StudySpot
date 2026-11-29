import { Controller, Get, Header, Param, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';

/** Custom scheme the app registers (Android intent filter, iOS CFBundleURLTypes). */
export const APP_RECEIPT_SCHEME_LINK = (token: string) => `studyspot://open/receipt/${token}`;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Receipt link landing page (PB-22, QR-003 to QR-005, EIR-014, DC-007). Owner: M6.
 *
 * The QR code on the receipt holds <PUBLIC_BASE_URL>/receipt/<token>. The phone camera
 * opens it. Where the app is installed and app links are verified, the OS opens the app
 * straight on /receipt/<token>; otherwise this page opens in the browser and offers the
 * app (custom scheme) and, when APP_WEB_URL is set, the StudySpot web app. Opening this
 * page does NOT claim the code: the 10-minute window starts only when the app (signed
 * in) opens the survey. Plain HTML, no script (the CSP from helmet allows none inline).
 */
@Controller('receipt')
export class ReceiptLandingController {
  private readonly appWebUrl: string;

  constructor(env: ConfigService) {
    this.appWebUrl = String(env.get('APP_WEB_URL', '') ?? '').replace(/\/+$/, '');
  }

  @Get(':token')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  open(@Param('token') token: string, @Res({ passthrough: true }) res: Response): string {
    if (!TOKEN_PATTERN.test(token)) {
      res.status(404);
      return page(
        'Not a StudySpot receipt code',
        '<p>This link is not a valid StudySpot receipt code. Scan the QR code on your receipt again.</p>',
      );
    }
    const appLink = escapeHtml(APP_RECEIPT_SCHEME_LINK(token));
    const webLink = this.appWebUrl
      ? escapeHtml(`${this.appWebUrl}/#/receipt/${token}`)
      : null;
    return page(
      'Rate your visit',
      `<p>Thanks for studying here. Answer three quick questions about crowd, noise and Wi-Fi
        in the StudySpot app and earn points for café coupons.</p>
       <p><a class="btn" href="${appLink}">Open in the StudySpot app</a></p>
       ${webLink ? `<p><a class="btn secondary" href="${webLink}">Continue in the browser</a></p>` : ''}
       <p class="hint">You will be asked to sign in if you are not. The code works once, for
        one account: the first account that opens it. After that you have 10 minutes to
        send the survey. An unscanned code expires 24 hours after your purchase.</p>`,
    );
  }
}

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} · StudySpot</title>
<style>
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; margin: 0; background: #F6F4EF; color: #1F2A27; }
  main { max-width: 420px; margin: 0 auto; padding: 32px 20px; }
  .brand { font-weight: 700; color: #2E6B5E; margin-bottom: 24px; }
  h1 { font-size: 26px; margin: 0 0 12px; }
  p { line-height: 1.5; }
  .btn { display: block; text-align: center; padding: 14px 18px; border-radius: 12px; background: #2E6B5E;
         color: #fff; text-decoration: none; font-weight: 600; }
  .btn.secondary { background: transparent; color: #2E6B5E; border: 2px solid #2E6B5E; }
  .hint { font-size: 14px; color: #55615D; }
</style>
</head>
<body><main><div class="brand">StudySpot</div><h1>${escapeHtml(title)}</h1>${body}</main></body>
</html>`;
}
