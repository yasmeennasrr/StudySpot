import { createHash, randomBytes } from 'node:crypto';

/**
 * Venue API keys (PB-35, FR-043, SEC-011, SEC-012). Shared by Administration, which
 * issues keys, and the venue API guard in QR Codes, which checks them.
 *
 * - A key is "ssv_" + 256 random bits from the OS generator in URL-safe base64
 *   (47 characters). It is shown to the administrator once and never stored.
 * - The database keeps only its SHA-256 hash (unique index, so the guard finds the
 *   key with one indexed lookup) and its first 12 characters, to tell keys apart.
 *   A fast hash is enough here: unlike a password, the key has 256 bits of entropy,
 *   so it cannot be guessed from the hash.
 */
export const VENUE_API_KEY_PREFIX = 'ssv_';
/** venue_api_keys.key_prefix is varchar(12). */
export const VENUE_API_KEY_VISIBLE_CHARS = 12;
/** "ssv_" + 43 base64url characters. */
const VENUE_API_KEY_PATTERN = /^ssv_[A-Za-z0-9_-]{43}$/;

export interface GeneratedVenueApiKey {
  apiKey: string;
  keyHash: string;
  keyPrefix: string;
}

export function generateVenueApiKey(): GeneratedVenueApiKey {
  const apiKey = VENUE_API_KEY_PREFIX + randomBytes(32).toString('base64url');
  return {
    apiKey,
    keyHash: hashVenueApiKey(apiKey),
    keyPrefix: apiKey.slice(0, VENUE_API_KEY_VISIBLE_CHARS),
  };
}

export function hashVenueApiKey(apiKey: string): string {
  return createHash('sha256').update(apiKey, 'utf8').digest('hex');
}

/** Cheap shape check before any database lookup. */
export function looksLikeVenueApiKey(value: unknown): value is string {
  return typeof value === 'string' && VENUE_API_KEY_PATTERN.test(value);
}
