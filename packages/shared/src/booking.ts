import { z } from 'zod';
import type { ErrorCode } from './auth';
import { phoneSchema } from './auth';
import { rupeesToPaise } from './money';

export const BOOKING_STATUSES = [
  'held',
  'confirmed',
  'checked_in',
  'completed',
  'expired',
  'cancelled',
  'no_show',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const WALLET_REASONS = [
  'refund',
  'conflict_refund',
  'referral',
  'booking_payment',
  'admin_adjustment',
  'membership_payment',
  'academy_fee',
] as const;
export type WalletReason = (typeof WALLET_REASONS)[number];

export const SLOT_STATUSES = ['free', 'held', 'booked', 'blocked'] as const;
export type SlotStatus = (typeof SLOT_STATUSES)[number];

/** Outcomes of `verify_checkin_token` / `check_in_booking`; rejections are logged, not raised. */
export const CHECKIN_RESULTS = [
  'checked_in',
  'already_checked_in',
  'invalid_token',
  'too_early',
  'too_late',
  'not_confirmed',
  'not_found',
] as const;
export type CheckInResult = (typeof CHECKIN_RESULTS)[number];

export type CheckInOutcome = {
  result: CheckInResult;
  booking_id: string | null;
  customer_name: string | null;
  resource_id: string | null;
  starts_at: string | null;
  ends_at: string | null;
};

/** One row of `find_checkin_bookings`. */
export type CounterBooking = {
  booking_id: string;
  customer_name: string | null;
  customer_phone: string | null;
  resource_id: string;
  starts_at: string;
  ends_at: string;
  status: BookingStatus;
  booking_type: string;
};

/** A scan captured while offline, replayed later with its original scan time. */
export const queuedScanSchema = z.object({
  token: z.string().min(1).max(700),
  scannedAt: z.iso.datetime({ offset: true }),
});
export type QueuedScan = z.infer<typeof queuedScanSchema>;

/** One row of `get_availability`. */
export type AvailabilitySlot = {
  resource_id: string;
  starts_at: string;
  ends_at: string;
  status: SlotStatus;
  price_paise: number | null;
  daypart: string | null;
  bookable: boolean;
};

export type SlotSelection = {
  resourceId: string;
  startsAt: string;
  endsAt: string;
  pricePaise: number;
  count: number;
};

/**
 * Validates that the chosen slot starts are bookable, on one court, and back-to-back,
 * and returns the combined window. Returns null for an empty or invalid selection.
 */
export function combineSlots(
  slots: readonly AvailabilitySlot[],
  resourceId: string,
  selectedStarts: readonly string[],
): SlotSelection | null {
  if (selectedStarts.length === 0) return null;
  const wanted = new Set(selectedStarts.map((s) => new Date(s).getTime()));
  const chosen = slots
    .filter((s) => s.resource_id === resourceId && wanted.has(new Date(s.starts_at).getTime()))
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
  if (chosen.length !== wanted.size) return null;
  let pricePaise = 0;
  for (const [i, slot] of chosen.entries()) {
    if (!slot.bookable || slot.price_paise === null) return null;
    const previous = chosen[i - 1];
    if (previous && new Date(previous.ends_at).getTime() !== new Date(slot.starts_at).getTime()) {
      return null;
    }
    pricePaise += slot.price_paise;
  }
  return {
    resourceId,
    startsAt: chosen[0]!.starts_at,
    endsAt: chosen.at(-1)!.ends_at,
    pricePaise,
    count: chosen.length,
  };
}

export type Coupon = {
  type: 'percent' | 'flat';
  value: number;
  max_discount_paise: number | null;
};

/** Mirrors the discount maths in `public.coupon_discount` (integer paise, rounded down). */
export function couponDiscountPaise(coupon: Coupon, pricePaise: number): number {
  if (coupon.type === 'percent') {
    return Math.min(
      Math.floor((pricePaise * coupon.value) / 100),
      coupon.max_discount_paise ?? pricePaise,
    );
  }
  return Math.min(coupon.value, pricePaise);
}

/** Mirrors `public.cancel_booking`: free (refund to wallet) at least `freeBeforeHours` before start. */
export function isFreeCancellation(startsAt: Date, now: Date, freeBeforeHours: number): boolean {
  return startsAt.getTime() - now.getTime() >= freeBeforeHours * 3_600_000;
}

const isoInstant = z.iso.datetime({ offset: true });

export const holdRequestSchema = z.object({
  resourceId: z.uuid(),
  startsAt: isoInstant,
  endsAt: isoInstant,
});

export const couponCodeSchema = z
  .string()
  .trim()
  .max(30, 'coupon_invalid' satisfies ErrorCode)
  .transform((v) => v.toUpperCase());

const optionalCount = () =>
  z.union([z.literal('').transform(() => null), z.coerce.number().int().min(1).max(100_000)]);
const optionalInstant = () =>
  z.union([
    z.literal('').transform(() => null),
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid_input' satisfies ErrorCode),
  ]);
const checkbox = () =>
  z
    .string()
    .optional()
    .transform((v) => v === 'on');

/**
 * Admin coupon form (README §7.5). `value` is a percent for `percent` coupons and rupees for
 * `flat` ones; dates are local venue dates (the caller converts them to instants).
 */
export const couponInputSchema = z
  .object({
    code: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .pipe(z.string().regex(/^[A-Z0-9_-]{3,30}$/, 'invalid_input' satisfies ErrorCode)),
    type: z.enum(['percent', 'flat']),
    value: z
      .string()
      .trim()
      .min(1, 'invalid_input' satisfies ErrorCode),
    maxDiscount: z.string().trim().default(''),
    minAmount: z.string().trim().default(''),
    validFrom: optionalInstant(),
    validTo: optionalInstant(),
    limitTotal: optionalCount(),
    limitPerUser: optionalCount(),
    audience: z.enum(['all', 'new', 'member']),
    stackable: checkbox(),
    isActive: checkbox(),
  })
  .transform((c, ctx) => {
    const value = c.type === 'percent' ? Number(c.value) : rupeesToPaise(c.value);
    const maxDiscount = c.maxDiscount === '' ? null : rupeesToPaise(c.maxDiscount);
    const minAmount = c.minAmount === '' ? 0 : rupeesToPaise(c.minAmount);
    const valid =
      value !== null &&
      Number.isInteger(value) &&
      value > 0 &&
      (c.type !== 'percent' || value <= 100) &&
      (c.maxDiscount === '' || (maxDiscount !== null && maxDiscount > 0)) &&
      minAmount !== null &&
      (!c.validFrom || !c.validTo || c.validTo > c.validFrom);
    if (!valid) {
      ctx.addIssue({ code: 'custom', message: 'invalid_input' satisfies ErrorCode });
      return z.NEVER;
    }
    return {
      code: c.code,
      type: c.type,
      value,
      maxDiscountPaise: c.type === 'percent' ? maxDiscount : null,
      minAmountPaise: minAmount,
      validFrom: c.validFrom,
      validTo: c.validTo,
      usageLimitTotal: c.limitTotal,
      usageLimitPerUser: c.limitPerUser,
      audience: c.audience,
      stackable: c.stackable,
      isActive: c.isActive,
    };
  });

/** Typed rupee amount ("1050", "250.50") to integer paise. */
const rupees = () =>
  z
    .string()
    .trim()
    .transform((value, ctx) => {
      const paise = rupeesToPaise(value);
      if (paise === null) {
        ctx.addIssue({ code: 'custom', message: 'invalid_input' satisfies ErrorCode });
        return z.NEVER;
      }
      return paise;
    });

const optionalRupees = () => z.union([z.literal('').transform(() => null), rupees()]);

export const openCashSessionSchema = z.object({ openingFloat: rupees() });

export const closeCashSessionSchema = z.object({
  countedCash: rupees(),
  note: z
    .string()
    .trim()
    .max(500, 'invalid_input' satisfies ErrorCode)
    .transform((v) => v || null),
});

export const WALK_IN_METHODS = ['cash', 'upi_counter'] as const;

export const walkInSchema = z.object({
  resourceId: z.uuid(),
  startsAt: isoInstant,
  hours: z.coerce.number().int().min(1).max(12),
  customerName: z
    .string()
    .trim()
    .min(1, 'name_too_short' satisfies ErrorCode)
    .max(80, 'name_too_long' satisfies ErrorCode),
  customerPhone: z.union([z.literal('').transform(() => null), phoneSchema]),
  method: z.enum(WALK_IN_METHODS),
  amount: optionalRupees(),
  idempotencyKey: z.uuid(),
});

/** Pool seats sold at the counter; staff take the safety declaration in person. */
export const counterSeatsSchema = z.object({
  sessionId: z.uuid(),
  seats: z.coerce.number().int().min(1).max(20),
  customerName: z
    .string()
    .trim()
    .min(1, 'name_too_short' satisfies ErrorCode)
    .max(80, 'name_too_long' satisfies ErrorCode),
  customerPhone: z.union([z.literal('').transform(() => null), phoneSchema]),
  method: z.enum(WALK_IN_METHODS),
  amount: optionalRupees(),
  declared: z.literal('on', { message: 'declaration_required' satisfies ErrorCode }),
  idempotencyKey: z.uuid(),
});
