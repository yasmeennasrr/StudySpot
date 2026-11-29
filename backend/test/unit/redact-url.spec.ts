import { redactUrl } from '../../src/common/logging/redact-url';

describe('TC-M1-107 request logs hide link tokens', () => {
  it('hides support, coupon and receipt tokens and keeps the rest of the URL', () => {
    expect(redactUrl('/api/v1/support/by-token/abcDEF123_-abcDEF123_/messages')).toBe(
      '/api/v1/support/by-token/[redacted]/messages',
    );
    expect(redactUrl('/api/v1/coupons/by-token/abcDEF123_-abcDEF123_?x=1')).toBe(
      '/api/v1/coupons/by-token/[redacted]?x=1',
    );
    expect(redactUrl('/receipt/SOMETOKEN')).toBe('/receipt/[redacted]');
    expect(redactUrl('/receipt/SOMETOKEN?utm=a')).toBe('/receipt/[redacted]?utm=a');
    expect(redactUrl('/api/v1/receipt-codes/SOMETOKEN/scan')).toBe(
      '/api/v1/receipt-codes/[redacted]/scan',
    );
    expect(redactUrl('/api/v1/receipt-codes/SOMETOKEN/survey')).toBe(
      '/api/v1/receipt-codes/[redacted]/survey',
    );
  });

  it('leaves URLs without tokens unchanged', () => {
    expect(redactUrl('/api/v1/venues?q=cafe')).toBe('/api/v1/venues?q=cafe');
    expect(redactUrl('/api/v1/venue/receipt-codes')).toBe('/api/v1/venue/receipt-codes');
  });

  it('pins edge cases', () => {
    expect(redactUrl('/api/v1/support/by-token/TOK/')).toBe('/api/v1/support/by-token/[redacted]/');
    expect(redactUrl('/api/v1/support/by-token/TOK')).toBe('/api/v1/support/by-token/[redacted]');
    expect(redactUrl('/api/v1/coupons/by-token/TOK/activate')).toBe(
      '/api/v1/coupons/by-token/[redacted]/activate',
    );
    expect(redactUrl('/receiptX/abc')).toBe('/receiptX/abc');
    expect(redactUrl('/api/v1/receipt/TOK')).toBe('/api/v1/receipt/[redacted]');
    expect(redactUrl('/Support/By-Token/TOK/messages')).toBe(
      '/Support/By-Token/[redacted]/messages',
    );
    expect(redactUrl('https://host/api/v1/coupons/by-token/TOK')).toBe(
      'https://host/api/v1/coupons/by-token/[redacted]',
    );
  });
});
