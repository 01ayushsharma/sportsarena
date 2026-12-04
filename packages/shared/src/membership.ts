import { z } from 'zod';
import type { ErrorCode } from './auth';
import { formatMessage, type Locale } from './i18n';
import type { Messages } from './i18n/en';
import { formatPaise } from './money';

export const BENEFIT_TYPES = ['percent_discount', 'included_hours', 'unlimited_offpeak'] as const;
export type BenefitType = (typeof BENEFIT_TYPES)[number];

export type PlanBenefit =
  | { type: 'percent_discount'; percent: number }
  | { type: 'included_hours'; hours: number; overagePricePaise: number }
  | { type: 'unlimited_offpeak'; peakPercent: number };

const int = (min: number, max: number) => z.number().int().min(min).max(max);

/** Mirrors `private.valid_benefit`: the jsonb `benefit_config` for each benefit type. */
export const benefitConfigSchemas = {
  percent_discount: z.object({ percent: int(1, 100) }),
  included_hours: z.object({ hours: int(1, 1000), overage_price_paise: int(0, 10_000_000) }),
  unlimited_offpeak: z.object({ peak_percent: int(0, 100) }),
} as const;

export function parseBenefit(type: string, config: unknown): PlanBenefit | null {
  switch (type) {
    case 'percent_discount': {
      const parsed = benefitConfigSchemas.percent_discount.safeParse(config);
      return parsed.success ? { type, percent: parsed.data.percent } : null;
    }
    case 'included_hours': {
      const parsed = benefitConfigSchemas.included_hours.safeParse(config);
      return parsed.success
        ? { type, hours: parsed.data.hours, overagePricePaise: parsed.data.overage_price_paise }
        : null;
    }
    case 'unlimited_offpeak': {
      const parsed = benefitConfigSchemas.unlimited_offpeak.safeParse(config);
      return parsed.success ? { type, peakPercent: parsed.data.peak_percent } : null;
    }
    default:
      return null;
  }
}

export type PricedSlot = { pricePaise: number; daypart: 'peak' | 'offpeak'; minutes: number };

/**
 * Mirrors `private.price_booking`: member price for consecutive slots given the minutes of
 * included time still available. Integer paise; percentages round down per slot.
 */
export function memberPrice(
  benefit: PlanBenefit,
  slots: readonly PricedSlot[],
  remainingIncludedMinutes = 0,
): { pricePaise: number; coveredMinutes: number } {
  let remaining = remainingIncludedMinutes;
  let pricePaise = 0;
  let coveredMinutes = 0;
  for (const slot of slots) {
    switch (benefit.type) {
      case 'percent_discount':
        pricePaise += Math.floor((slot.pricePaise * (100 - benefit.percent)) / 100);
        break;
      case 'unlimited_offpeak':
        if (slot.daypart === 'peak') {
          pricePaise += Math.floor((slot.pricePaise * (100 - benefit.peakPercent)) / 100);
        }
        break;
      case 'included_hours':
        if (remaining >= slot.minutes) {
          remaining -= slot.minutes;
          coveredMinutes += slot.minutes;
        } else {
          // The overage is an hourly rate; slots shorter than an hour pay their share.
          const overage = Math.floor((benefit.overagePricePaise * slot.minutes) / 60);
          pricePaise += Math.min(overage, slot.pricePaise);
        }
        break;
    }
  }
  return { pricePaise, coveredMinutes };
}

/** Effective hourly rate shown on plan cards, e.g. ₹2,000 / 8 h = ₹250. */
export function effectiveHourlyPaise(pricePaise: number, includedHours: number): number {
  return Math.round(pricePaise / includedHours);
}

const planCode = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]{2,30}$/, 'invalid_input' satisfies ErrorCode);
const planName = z
  .string()
  .trim()
  .min(1, 'invalid_input' satisfies ErrorCode)
  .max(60, 'invalid_input' satisfies ErrorCode);

/** A member-pass QR (from `issue_member_pass`) rather than a booking or child QR. */
export function isMemberPassToken(token: string): boolean {
  const [body] = token.trim().split('.');
  if (!body || !/^[A-Za-z0-9_-]+$/.test(body)) return false;
  try {
    const json = atob(body.replace(/-/g, '+').replace(/_/g, '/'));
    return (JSON.parse(json) as { t?: unknown }).t === 'member';
  } catch {
    return false;
  }
}

/** A plan covering every sport (`membership_plans.sports` is null). */
export function isSuperPlan(plan: { sports: string[] | null }): boolean {
  return plan.sports === null;
}

export type PlanSummary = {
  sports: string[] | null;
  duration_days: number;
  price_paise: number;
  benefit_type: string;
  benefit_config: unknown;
  allows_recurring: boolean;
  max_freeze_days: number;
};

/** Customer-facing lines for a plan card (web and mobile). */
export function planBenefitLines(
  plan: PlanSummary,
  locale: Locale,
  t: Messages['membership'],
  sportName: ReadonlyMap<string, string>,
): string[] {
  const benefit = parseBenefit(plan.benefit_type, plan.benefit_config);
  const lines = [
    isSuperPlan(plan)
      ? t.allSports
      : formatMessage(t.sportsCovered, {
          sports: (plan.sports ?? []).flatMap((id) => sportName.get(id) ?? []).join(', '),
        }),
    formatMessage(t.validity, { days: plan.duration_days }),
  ];
  if (benefit?.type === 'included_hours') {
    lines.push(
      formatMessage(t.included, { hours: benefit.hours }),
      formatMessage(t.effective, {
        rate: formatPaise(effectiveHourlyPaise(plan.price_paise, benefit.hours), locale),
      }),
      formatMessage(t.overage, { rate: formatPaise(benefit.overagePricePaise, locale) }),
    );
  } else if (benefit?.type === 'percent_discount') {
    lines.push(formatMessage(t.percentBenefit, { percent: benefit.percent }));
  } else if (benefit?.type === 'unlimited_offpeak') {
    lines.push(formatMessage(t.unlimitedBenefit, { percent: benefit.peakPercent }));
  }
  if (plan.allows_recurring) lines.push(t.recurringIncluded);
  if (plan.max_freeze_days > 0) {
    lines.push(formatMessage(t.freezeAllowed, { days: plan.max_freeze_days }));
  }
  if (isSuperPlan(plan)) lines.push(t.poolNotIncluded);
  return lines;
}

/**
 * Admin plan form (rupee fields are converted to paise by the caller's rupee parser).
 * `sportIds` comes from `form.getAll` (one checkbox per sport); `allSports` makes a Super plan.
 */
export const planInputSchema = z
  .object({
    code: planCode,
    nameEn: planName,
    nameHi: planName,
    durationDays: z.coerce.number().int().min(1).max(730),
    benefitType: z.enum(BENEFIT_TYPES),
    benefitValue: z.coerce.number().int().min(0).max(1000),
    maxFreezeDays: z.coerce.number().int().min(0).max(365),
    allowsRecurring: z
      .string()
      .optional()
      .transform((v) => v === 'on'),
    isActive: z
      .string()
      .optional()
      .transform((v) => v === 'on'),
    sortOrder: z.coerce.number().int().min(0).max(1000),
    allSports: z
      .string()
      .optional()
      .transform((v) => v === 'on'),
    sportIds: z.array(z.uuid()).default([]),
  })
  .refine((p) => p.allSports || p.sportIds.length > 0, {
    message: 'plan_sports_required' satisfies ErrorCode,
    path: ['sportIds'],
  })
  .transform(({ allSports, sportIds, ...rest }) => ({
    ...rest,
    sports: allSports ? null : [...new Set(sportIds)],
  }));

export const freezeInputSchema = z.object({
  membershipId: z.uuid(),
  from: z.iso.date(),
  days: z.coerce.number().int().min(1).max(365),
});

export const recurringInputSchema = z
  .object({
    resourceId: z.uuid(),
    dayOfWeek: z.coerce.number().int().min(0).max(6),
    startTime: z.string().regex(/^\d{2}:\d{2}$/, 'invalid_input' satisfies ErrorCode),
    hours: z.coerce.number().int().min(1).max(3),
  })
  .transform(({ startTime, hours, ...rest }) => {
    const [h, m] = startTime.split(':').map(Number) as [number, number];
    const endMinutes = h * 60 + m + hours * 60;
    return {
      ...rest,
      startTime,
      endTime: `${String(Math.floor(endMinutes / 60)).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`,
      overMidnight: endMinutes > 24 * 60,
    };
  });
