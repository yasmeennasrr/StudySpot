import { createHash } from 'node:crypto';
import {
  LINK_DAYS_AFTER_CLOSE,
  MAX_UNRESOLVED_PER_REPLY_EMAIL,
  REQUESTER_MESSAGE_MAX,
  STAFF_MESSAGE_MAX,
  SUPPORT_REFERENCE_ALPHABET,
  confirmationEmail,
  generateReference,
  hashSupportToken,
  isLinkUsable,
  newSupportToken,
  replyEmail,
  supportLink,
} from '../../src/modules/support/support.rules';

// TC-M1-108 support references, tokens, links and e-mails
describe('support rules', () => {
  it('exposes the agreed limits', () => {
    expect(SUPPORT_REFERENCE_ALPHABET).toBe('23456789ABCDEFGHJKMNPQRSTUVWXYZ');
    expect(REQUESTER_MESSAGE_MAX).toBe(2000);
    expect(STAFF_MESSAGE_MAX).toBe(4000);
    expect(MAX_UNRESOLVED_PER_REPLY_EMAIL).toBe(3);
    expect(LINK_DAYS_AFTER_CLOSE).toBe(30);
  });

  describe('generateReference', () => {
    it('matches SUP- plus 6 characters of the alphabet', () => {
      for (let i = 0; i < 50; i += 1) {
        expect(generateReference()).toMatch(/^SUP-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
      }
    });
    it('maps zero bytes to the first character', () => {
      expect(generateReference(() => Buffer.alloc(6))).toBe('SUP-222222');
    });
    it('maps the highest byte inside the alphabet', () => {
      // 255 % 31 = 7, the 8th alphabet character
      expect(generateReference(() => Buffer.alloc(6, 255))).toBe('SUP-999999');
    });
    it('asks the generator for 6 bytes', () => {
      const sizes: number[] = [];
      generateReference((n: number) => {
        sizes.push(n);
        return Buffer.alloc(n);
      });
      expect(sizes).toEqual([6]);
    });
  });

  describe('tokens', () => {
    it('newSupportToken is 22 URL-safe characters and differs each time', () => {
      const a = newSupportToken();
      expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(newSupportToken()).not.toBe(a);
    });
    it('newSupportToken encodes 16 injected bytes', () => {
      const sizes: number[] = [];
      const token = newSupportToken((n: number) => {
        sizes.push(n);
        return Buffer.alloc(n);
      });
      expect(sizes).toEqual([16]);
      expect(token).toBe('AAAAAAAAAAAAAAAAAAAAAA');
    });
    it('hashSupportToken is sha256 hex', () => {
      expect(hashSupportToken('x')).toBe(createHash('sha256').update('x').digest('hex'));
    });
  });

  describe('supportLink', () => {
    it('puts the token in the fragment', () => {
      expect(supportLink('https://s.example/', 'T')).toBe('https://s.example/support/#t=T');
    });
    it('copes with no or several trailing slashes', () => {
      expect(supportLink('https://s.example', 'T')).toBe('https://s.example/support/#t=T');
      expect(supportLink('https://s.example///', 'T')).toBe('https://s.example/support/#t=T');
    });
  });

  describe('isLinkUsable', () => {
    const now = new Date('2026-12-30T12:00:00.000Z');
    const DAY = 24 * 60 * 60 * 1000;
    it('is true while open or answered', () => {
      expect(isLinkUsable({ status: 'open', closedAt: null }, now)).toBe(true);
      expect(isLinkUsable({ status: 'answered', closedAt: null }, now)).toBe(true);
    });
    it('is true when closed exactly 30 days ago', () => {
      const closedAt = new Date(now.getTime() - 30 * DAY);
      expect(isLinkUsable({ status: 'closed', closedAt }, now)).toBe(true);
    });
    it('is false 30 days and 1 ms after closing', () => {
      const closedAt = new Date(now.getTime() - 30 * DAY - 1);
      expect(isLinkUsable({ status: 'closed', closedAt }, now)).toBe(false);
    });
    it('is true when closed just now', () => {
      expect(isLinkUsable({ status: 'closed', closedAt: now }, now)).toBe(true);
    });
    it('is false for a closed ticket with no close time', () => {
      expect(isLinkUsable({ status: 'closed', closedAt: null }, now)).toBe(false);
    });
  });

  describe('e-mails', () => {
    const link = 'https://s.example/support/#t=T';
    it('confirmationEmail', () => {
      const m = confirmationEmail({ to: 'a@b.c', reference: 'SUP-ABC234', link });
      expect(m.to).toBe('a@b.c');
      expect(m.subject).toBe('We got your StudySpot request SUP-ABC234');
      expect(m.text).toContain(link);
      expect(m.text).toContain('SUP-ABC234');
      expect(m.text).toContain('We will answer by e-mail.');
      expect(m.html).toContain(link);
      expect(m.html).toContain('SUP-ABC234');
    });
    // The form takes any reply address, so the confirmation must carry no text the sender chose.
    it('confirmationEmail does not repeat the message, in the text or the HTML part', () => {
      const m = confirmationEmail({ to: 'a@b.c', reference: 'SUP-ABC234', link });
      expect(`${m.text} ${m.html}`).not.toMatch(/you wrote/i);
      expect(m.text.split('\n')).toEqual([
        'Hi,',
        '',
        'We got your request. Your reference is SUP-ABC234.',
        '',
        `Follow your request and read our reply here: ${link}`,
        '',
        'We will answer by e-mail.',
      ]);
    });
    it('replyEmail', () => {
      const m = replyEmail({ to: 'a@b.c', reference: 'SUP-ABC234', reply: 'Try again', link });
      expect(m.subject).toBe('StudySpot support replied to SUP-ABC234');
      expect(m.text).toContain('Try again');
      expect(m.text).toContain(link);
      expect(m.html).toContain('Try again');
    });
    it('escapes HTML in the reply and the reference', () => {
      const bad = '<script>alert(1)</script>';
      const c = confirmationEmail({ to: 'a@b.c', reference: bad, link });
      expect(c.html).toContain('&lt;script&gt;');
      expect(c.html).not.toContain('<script>');
      const r = replyEmail({ to: 'a@b.c', reference: 'SUP-ABC234', reply: bad, link });
      expect(r.html).toContain('&lt;script&gt;');
      expect(r.html).not.toContain('<script>');
    });
    it('escapes ampersands, quotes and line breaks in the reply', () => {
      const tricky = `a & "b" 'c'${String.fromCharCode(13, 10)}d`;
      const expected = 'a &amp; &quot;b&quot; &#39;c&#39;<br>d';
      const r = replyEmail({ to: 'a@b.c', reference: 'SUP-ABC234', reply: tricky, link });
      expect(r.html).toContain(expected);
    });
    it('escapes quotes in the link attribute', () => {
      const m = confirmationEmail({ to: 'a@b.c', reference: 'R', link: 'https://x/"onclick="y' });
      expect(m.html).toContain('href="https://x/&quot;onclick=&quot;y"');
      expect(m.html).not.toContain('"onclick="');
    });
    // Guards the template wording only; it cannot know whether an account exists.
    it('does not say whether an account exists', () => {
      for (const m of [
        confirmationEmail({ to: 'a@b.c', reference: 'SUP-ABC234', link }),
        replyEmail({ to: 'a@b.c', reference: 'SUP-ABC234', reply: 'r', link }),
      ]) {
        expect(`${m.text} ${m.html}`).not.toMatch(/account/i);
      }
    });
  });
});
