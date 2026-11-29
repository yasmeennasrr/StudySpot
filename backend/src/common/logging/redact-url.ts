const REDACTED = '[redacted]';

/** Path prefixes whose next segment is a secret link token. */
const TOKEN_PATHS: RegExp[] = [
  /(\/support\/by-token\/)[^/?#]+/,
  /(\/coupons\/by-token\/)[^/?#]+/,
  /(\/receipt-codes\/)[^/?#]+(?=\/(?:scan|survey)(?:[/?#]|$))/,
  /^(\/receipt\/)[^/?#]+/,
];

/** Replace link tokens in a request URL so they never reach the logs. */
export function redactUrl(url: string): string {
  return TOKEN_PATHS.reduce((out, re) => out.replace(re, `$1${REDACTED}`), url);
}
