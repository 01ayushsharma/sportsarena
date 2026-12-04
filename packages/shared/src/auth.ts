import { z } from 'zod';
import { INDIA_COUNTRY_CODE } from './constants';

const INDIAN_MOBILE = /^[6-9]\d{9}$/;

/** Language-neutral error codes; apps translate them via `messages.errors`. */
export const ERROR_CODES = [
  'invalid_phone',
  'invalid_otp',
  'name_too_short',
  'name_too_long',
  'invalid_input',
  'otp_invalid',
  'too_many_requests',
  'sms_failed',
  'network',
  'forbidden',
  'duplicate',
  'overlap',
  // Raised by booking/payment RPCs (supabase/migrations/*_bookings_payments.sql) as P0001 messages.
  'account_restricted',
  'invalid_slot',
  'outside_hours',
  'in_past',
  'window_closed',
  'daily_limit',
  'too_many_holds',
  'no_price',
  'slot_unavailable',
  'hold_expired',
  'coupon_invalid',
  'coupon_expired',
  'coupon_not_eligible',
  'coupon_used',
  'coupon_min_amount',
  'insufficient_wallet',
  'cancel_not_allowed',
  'no_open_cash_session',
  'cash_session_open',
  'cash_session_closed',
  'payment_mismatch',
  'payment_failed',
  'checkin_not_allowed',
  'no_show_not_allowed',
  'no_show_too_early',
  'plan_unavailable',
  'membership_not_pending',
  'customer_not_found',
  'freeze_invalid',
  'freeze_active',
  'freeze_limit',
  'recurring_not_allowed',
  'recurring_limit',
  'coach_not_verified',
  'consent_required',
  'batch_unavailable',
  'batch_not_eligible',
  'already_enrolled',
  'batch_full',
  'school_code_invalid',
  'invalid_amount',
  'no_session',
  'invalid_token',
  'guardian_not_authorised',
  'female_staff_required',
  'use_sessions',
  'session_unavailable',
  'session_full',
  'lifeguard_required',
  'declaration_required',
  'plan_sports_required',
  'referral_invalid',
  'referral_already_used',
  'referral_not_eligible',
  'account_has_active_items',
  'pickup_code_expired',
  'pickup_code_invalid',
  'nothing_due',
  'generic',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

function isErrorCode(value: string): value is ErrorCode {
  return (ERROR_CODES as readonly string[]).includes(value);
}

/**
 * Normalises user-typed Indian mobile numbers to E.164 (+91XXXXXXXXXX).
 * Accepts spaces, dashes, a leading 0, 91 or +91. Returns null if invalid.
 */
export function toIndianE164(input: string): string | null {
  let digits = input.replace(/[\s\-()]/g, '');
  if (digits.startsWith('+91')) digits = digits.slice(3);
  else if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return INDIAN_MOBILE.test(digits) ? `${INDIA_COUNTRY_CODE}${digits}` : null;
}

export const phoneSchema = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const e164 = toIndianE164(value);
    if (!e164) {
      ctx.addIssue({ code: 'custom', message: 'invalid_phone' satisfies ErrorCode });
      return z.NEVER;
    }
    return e164;
  });

export const otpSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'invalid_otp' satisfies ErrorCode);

export const fullNameSchema = z
  .string()
  .trim()
  .min(2, 'name_too_short' satisfies ErrorCode)
  .max(80, 'name_too_long' satisfies ErrorCode);

export const requestOtpSchema = z.object({ phone: phoneSchema });
export const verifyOtpSchema = z.object({ phone: phoneSchema, token: otpSchema });
export const completeProfileSchema = z.object({ fullName: fullNameSchema });

export type RequestOtpInput = z.input<typeof requestOtpSchema>;
export type VerifyOtpInput = z.input<typeof verifyOtpSchema>;
export type CompleteProfileInput = z.input<typeof completeProfileSchema>;

/** Error code of the first validation issue, for simple single-field forms. */
export function firstIssueCode(error: z.ZodError): ErrorCode {
  const message = error.issues[0]?.message ?? '';
  return isErrorCode(message) ? message : 'invalid_input';
}

/** Maps a Supabase Auth error (or anything thrown) to an error code. */
export function authErrorCode(error: unknown): ErrorCode {
  if (typeof error !== 'object' || error === null) return 'generic';
  const { code, status, name, message } = error as {
    code?: unknown;
    status?: unknown;
    name?: unknown;
    message?: unknown;
  };
  // supabase-js reports fetch failures as AuthRetryableFetchError with status 0.
  if (name === 'AuthRetryableFetchError' || status === 0) return 'network';
  if (name === 'TypeError' && typeof message === 'string' && /fetch|network/i.test(message)) {
    return 'network';
  }
  if (code === 'otp_expired' || code === 'invalid_credentials') return 'otp_invalid';
  if (status === 429 || (typeof code === 'string' && code.startsWith('over_'))) {
    return 'too_many_requests';
  }
  if (code === 'sms_send_failed') return 'sms_failed';
  return 'generic';
}

/** Maps a Postgres/PostgREST error (by SQLSTATE) to an error code for data forms. */
export function dataErrorCode(error: unknown): ErrorCode {
  if (typeof error !== 'object' || error === null) return 'generic';
  const { code, message } = error as { code?: unknown; message?: unknown };
  switch (code) {
    case 'P0001':
      return typeof message === 'string' && isErrorCode(message) ? message : 'generic';
    case '42501':
      return 'forbidden';
    case '23505':
      return 'duplicate';
    case '23P01':
      return 'overlap';
    case '23502':
    case '23503':
    case '23514':
    case '22P02':
    case '22007':
    case '22008':
      return 'invalid_input';
    default:
      return authErrorCode(error);
  }
}
