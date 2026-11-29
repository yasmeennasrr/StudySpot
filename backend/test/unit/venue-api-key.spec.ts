import { createHash } from 'node:crypto';
import {
  generateVenueApiKey,
  hashVenueApiKey,
  looksLikeVenueApiKey,
  VENUE_API_KEY_VISIBLE_CHARS,
} from '../../src/common/venue-api-key';

describe('Venue API keys (PB-35, SEC-011, SEC-012)', () => {
  it('TC-M6-72 keys are 256 random bits shown once; only the SHA-256 hash and a 12-character prefix are kept, and malformed keys are refused before any lookup', () => {
    const keys = Array.from({ length: 500 }, () => generateVenueApiKey());
    for (const k of keys) {
      expect(k.apiKey).toMatch(/^ssv_[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(k.apiKey.slice(4), 'base64url')).toHaveLength(32);
      expect(k.keyHash).toBe(createHash('sha256').update(k.apiKey).digest('hex'));
      expect(k.keyHash).toHaveLength(64); // fits venue_api_keys.key_hash varchar(128)
      expect(k.keyPrefix).toBe(k.apiKey.slice(0, VENUE_API_KEY_VISIBLE_CHARS));
      expect(k.keyPrefix).toHaveLength(12); // varchar(12)
      expect(k.keyHash).not.toContain(k.apiKey.slice(4));
      expect(looksLikeVenueApiKey(k.apiKey)).toBe(true);
    }
    // Never the same key twice, and the hash is stable.
    expect(new Set(keys.map((k) => k.apiKey)).size).toBe(500);
    expect(hashVenueApiKey(keys[0].apiKey)).toBe(keys[0].keyHash);

    for (const bad of [
      undefined,
      null,
      '',
      'ssv_',
      `ssv_${'A'.repeat(42)}`,
      `ssv_${'A'.repeat(44)}`,
      `sk_${'A'.repeat(44)}`,
      `ssv_${'A'.repeat(42)}=`,
      `ssv_${'A'.repeat(42)}/`,
      'Bearer abc',
    ]) {
      expect(looksLikeVenueApiKey(bad)).toBe(false);
    }
  });
});
