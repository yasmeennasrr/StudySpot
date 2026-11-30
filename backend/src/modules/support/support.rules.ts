import { createHash, randomBytes } from 'node:crypto';
import type { EmailMessage, SupportStatus } from '../../contracts';

/**
 * Pure rules of Support tickets (design 2026-11-29). No database and no clock here,
 * so every rule is unit-tested at its boundary (test/unit/support.rules.spec.ts).
 */

/** 31 characters: 2-9 and A-Z without 0, 1, I, L and O, so a reference is easy to read out. */
export const SUPPORT_REFERENCE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const REQUESTER_MESSAGE_MAX = 2000;
export const STAFF_MESSAGE_MAX = 4000;
export const MAX_UNRESOLVED_PER_REPLY_EMAIL = 3;
/** A closed ticket's link keeps working for this many days after it was closed. */
export const LINK_DAYS_AFTER_CLOSE = 30;

const LINK_MS_AFTER_CLOSE = LINK_DAYS_AFTER_CLOSE * 24 * 60 * 60 * 1000;

/** SUP- plus 6 characters from the secure generator (a tiny modulo bias is acceptable here). */
export function generateReference(random: (size: number) => Buffer = randomBytes): string {
  const bytes = random(6);
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += SUPPORT_REFERENCE_ALPHABET[bytes[i] % SUPPORT_REFERENCE_ALPHABET.length];
  }
  return `SUP-${out}`;
}

/** Ticket-link token: 128 random bits in URL-safe base64 (22 characters). */
export function newSupportToken(random: (size: number) => Buffer = randomBytes): string {
  return random(16).toString('base64url');
}

/** Only the SHA-256 of the token is stored, so a database leak cannot open tickets. */
export function hashSupportToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function supportLink(publicBaseUrl: string, token: string): string {
  // The token rides in the fragment (#), which browsers never send to a server or a log.
  return `${publicBaseUrl.replace(/\/+$/, '')}/support/#t=${token}`;
}

/** The link works while the ticket is not closed, and for 30 days (inclusive) after it closed. */
export function isLinkUsable(
  t: { status: SupportStatus; closedAt: Date | null },
  now: Date,
): boolean {
  if (t.status !== 'closed') return true;
  if (!t.closedAt) return false;
  return now.getTime() - t.closedAt.getTime() <= LINK_MS_AFTER_CLOSE;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Message text in HTML: escaped, with line breaks kept. */
function htmlBlock(value: string): string {
  return escapeHtml(value).replace(/\r?\n/g, '<br>');
}

const PAGE_STYLE = 'font-family:Arial,Helvetica,sans-serif;color:#1d1b20;line-height:1.5';
const QUOTE_STYLE = 'margin:8px 0;padding:8px 12px;border-left:3px solid #cac4d0;background:#f5f5f5';

/**
 * Sent when a request arrives. Says nothing about whether an account exists for the address.
 * It does not repeat the student's message: anyone can send a request to any reply address, so
 * quoting the text would let the form send arbitrary text to any inbox. The message is on the
 * private page behind the link.
 */
export function confirmationEmail(a: { to: string; reference: string; link: string }): EmailMessage {
  const { to, reference, link } = a;
  const text = [
    'Hi,',
    '',
    `We got your request. Your reference is ${reference}.`,
    '',
    `Follow your request and read our reply here: ${link}`,
    '',
    'We will answer by e-mail.',
  ].join('\n');
  const html = `<!doctype html><html><body style="${PAGE_STYLE}">
<p>Hi,</p>
<p>We got your request. Your reference is <strong>${escapeHtml(reference)}</strong>.</p>
<p><a href="${escapeHtml(link)}">Follow your request and read our reply</a></p>
<p style="color:#49454f;font-size:14px">We will answer by e-mail.</p>
</body></html>`;
  return { to, subject: `We got your StudySpot request ${reference}`, text, html };
}

/** Sent when staff reply. Says nothing about whether an account exists for the address. */
export function replyEmail(a: {
  to: string;
  reference: string;
  reply: string;
  link: string;
}): EmailMessage {
  const { to, reference, reply, link } = a;
  const text = [
    'Hi,',
    '',
    `StudySpot support replied to your request ${reference}:`,
    '',
    reply,
    '',
    `Read the whole conversation and answer here: ${link}`,
  ].join('\n');
  const html = `<!doctype html><html><body style="${PAGE_STYLE}">
<p>Hi,</p>
<p>StudySpot support replied to your request <strong>${escapeHtml(reference)}</strong>:</p>
<p style="${QUOTE_STYLE}">${htmlBlock(reply)}</p>
<p><a href="${escapeHtml(link)}">Read the whole conversation and answer</a></p>
</body></html>`;
  return { to, subject: `StudySpot support replied to ${reference}`, text, html };
}
