import { describe, expect, it } from 'vitest';
import { parseSentryDsn, scrub, sentryEnvelope } from './error-reporting';

describe('parseSentryDsn', () => {
  it('builds the envelope endpoint from a DSN', () => {
    expect(parseSentryDsn('https://abc123@o1.ingest.sentry.io/4507')).toEqual({
      endpoint: 'https://o1.ingest.sentry.io/api/4507/envelope/',
      publicKey: 'abc123',
      dsn: 'https://abc123@o1.ingest.sentry.io/4507',
    });
  });

  it('ignores missing, insecure or malformed DSNs', () => {
    expect(parseSentryDsn(undefined)).toBeNull();
    expect(parseSentryDsn('')).toBeNull();
    expect(parseSentryDsn('http://abc@host/1')).toBeNull();
    expect(parseSentryDsn('https://host/1')).toBeNull();
    expect(parseSentryDsn('https://abc@host/not-a-number')).toBeNull();
    expect(parseSentryDsn('not a url')).toBeNull();
  });
});

describe('sentryEnvelope', () => {
  it('sends the error without customer phone numbers', () => {
    const lines = sentryEnvelope(new Error('Hold failed for +91 98765 43210'), {
      platform: 'web-server',
      tags: { route: '/book' },
    }).split('\n');
    expect(lines).toHaveLength(3);
    const event = JSON.parse(lines[2]!) as {
      tags: Record<string, string>;
      exception: { values: { type: string; value: string }[] };
    };
    expect(event.tags).toEqual({ platform: 'web-server', route: '/book' });
    expect(event.exception.values[0]).toMatchObject({
      type: 'Error',
      value: 'Hold failed for [phone]',
    });
  });

  it('scrubs and truncates long text', () => {
    expect(scrub('call 9876543210 now')).toBe('call [phone] now');
    expect(scrub('x'.repeat(5000))).toHaveLength(4000);
  });
});
