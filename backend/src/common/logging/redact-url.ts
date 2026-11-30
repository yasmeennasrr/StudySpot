const REDACTED = '[redacted]';

/** Path prefixes whose next segment is a secret link token (routing is case-insensitive). */
const TOKEN_PATHS: RegExp[] = [
  /(\/support\/by-token\/)[^/?#]+/gi,
  /(\/coupons\/by-token\/)[^/?#]+/gi,
  /(\/receipt-codes\/)[^/?#]+(?=\/(?:scan|survey)(?:[/?#]|$))/gi,
  /(\/receipt\/)[^/?#]+/gi,
];

/** Replace link tokens in a request URL so they never reach the logs. */
export function redactUrl(url: string): string {
  return TOKEN_PATHS.reduce((out, re) => out.replace(re, `$1${REDACTED}`), url);
}
