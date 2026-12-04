import { describe, expect, it } from 'vitest';
import {
  authErrorCode,
  completeProfileSchema,
  dataErrorCode,
  firstIssueCode,
  otpSchema,
  phoneSchema,
  toIndianE164,
} from './auth';

describe('toIndianE164', () => {
  it.each([
    ['9876543210', '+919876543210'],
    ['98765 43210', '+919876543210'],
    ['098765-43210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['+91 98765 43210', '+919876543210'],
    ['6000000000', '+916000000000'],
  ])('normalises %s', (input, expected) => {
    expect(toIndianE164(input)).toBe(expected);
  });

  it.each(['', '12345', '5876543210', '98765432101', '+1 9876543210', 'abcdefghij'])(
    'rejects %s',
    (input) => {
      expect(toIndianE164(input)).toBeNull();
    },
  );
});

describe('phoneSchema', () => {
  it('outputs E.164', () => {
    expect(phoneSchema.parse(' 9876543210 ')).toBe('+919876543210');
  });

  it('reports an error code', () => {
    const result = phoneSchema.safeParse('123');
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(firstIssueCode(result.error)).toBe('invalid_phone');
    }
  });
});

describe('otpSchema', () => {
  it('accepts exactly 6 digits', () => {
    expect(otpSchema.safeParse('123456').success).toBe(true);
    expect(otpSchema.safeParse('12345').success).toBe(false);
    expect(otpSchema.safeParse('12345a').success).toBe(false);
  });
});

describe('completeProfileSchema', () => {
  it('trims and bounds the name', () => {
    expect(completeProfileSchema.parse({ fullName: '  Asha Patil ' }).fullName).toBe('Asha Patil');
    expect(completeProfileSchema.safeParse({ fullName: 'A' }).success).toBe(false);
    expect(completeProfileSchema.safeParse({ fullName: 'x'.repeat(81) }).success).toBe(false);
  });

  it('reports length error codes', () => {
    const short = completeProfileSchema.safeParse({ fullName: 'A' });
    const long = completeProfileSchema.safeParse({ fullName: 'x'.repeat(81) });
    expect(!short.success && firstIssueCode(short.error)).toBe('name_too_short');
    expect(!long.success && firstIssueCode(long.error)).toBe('name_too_long');
  });

  it('falls back to invalid_input for non-string input', () => {
    const result = completeProfileSchema.safeParse({ fullName: 42 });
    expect(!result.success && firstIssueCode(result.error)).toBe('invalid_input');
  });
});

describe('authErrorCode', () => {
  it.each([
    [{ code: 'otp_expired', status: 403 }, 'otp_invalid'],
    [{ code: 'over_sms_send_rate_limit', status: 429 }, 'too_many_requests'],
    [{ status: 429 }, 'too_many_requests'],
    [{ code: 'sms_send_failed', status: 500 }, 'sms_failed'],
    [{ name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' }, 'network'],
    [new TypeError('Failed to fetch'), 'network'],
    [new TypeError('x is not a function'), 'generic'],
    [{ code: 'unexpected_failure' }, 'generic'],
    [new Error('boom'), 'generic'],
    [null, 'generic'],
  ])('maps %o', (input, expected) => {
    expect(authErrorCode(input)).toBe(expected);
  });
});

describe('dataErrorCode', () => {
  it.each([
    [{ code: '42501' }, 'forbidden'],
    [{ code: '23505' }, 'duplicate'],
    [{ code: '23P01' }, 'overlap'],
    [{ code: '23514' }, 'invalid_input'],
    [{ code: '22P02' }, 'invalid_input'],
    [{ name: 'AuthRetryableFetchError', status: 0 }, 'network'],
    [{ code: 'XX000' }, 'generic'],
    [{ code: 'P0001', message: 'slot_unavailable' }, 'slot_unavailable'],
    [{ code: 'P0001', message: 'coupon_used' }, 'coupon_used'],
    [{ code: 'P0001', message: 'some internal detail' }, 'generic'],
  ])('maps %o', (input, expected) => {
    expect(dataErrorCode(input)).toBe(expected);
  });
});
