import { z } from 'zod';
import { phoneSchema } from './auth';
import { rupeesToPaise } from './money';
import { timeToMinutes } from './time';

/** HTML checkboxes submit "on" when ticked and nothing when not. */
const formBoolean = z.preprocess((v) => v === true || v === 'on' || v === 'true', z.boolean());
/** Empty <select>/<input> values mean "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' || v === undefined ? null : v), schema.nullable());

const uuid = z.uuid();
const timeOfDay = z
  .string()
  .regex(/^\d{2}:\d{2}(:\d{2})?$/)
  .refine((v) => {
    try {
      timeToMinutes(v);
      return true;
    } catch {
      return false;
    }
  });
const isoDate = z.iso.date();
const dayOfWeek = z.coerce.number().int().min(0).max(6);
const sortOrder = z.coerce.number().int().min(0).max(1000).default(0);
const nameEn = z.string().trim().min(1).max(60);
const nameHi = z.string().trim().min(1).max(60);
const rupees = z.string().transform((value, ctx) => {
  const paise = rupeesToPaise(value);
  if (paise === null) {
    ctx.addIssue({ code: 'custom', message: 'invalid_input' });
    return z.NEVER;
  }
  return paise;
});

const after = (a: string, b: string) => timeToMinutes(b) > timeToMinutes(a);

export const sportInputSchema = z.object({
  slug: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,39}$/),
  nameEn: z.string().trim().min(2).max(60),
  nameHi,
  slotMinutes: z.coerce
    .number()
    .int()
    .min(15)
    .max(240)
    .refine((m) => 1440 % m === 0),
  isActive: formBoolean,
  sortOrder,
  bookingMode: z.enum(['exclusive', 'capacity']).default('exclusive'),
});

export const BOOKING_MODES = ['exclusive', 'capacity'] as const;
export type BookingMode = (typeof BOOKING_MODES)[number];

export const SESSION_AUDIENCES = ['all', 'kids', 'adults', 'women'] as const;
export type SessionAudience = (typeof SESSION_AUDIENCES)[number];

/** One row of `get_session_availability`. */
export type SessionSlot = {
  session_id: string;
  resource_id: string;
  starts_at: string;
  ends_at: string;
  capacity: number;
  seats_left: number;
  audience: SessionAudience;
  price_paise: number | null;
  bookable: boolean;
};

export const courtInputSchema = z.object({
  sportId: uuid,
  nameEn,
  nameHi,
  capacity: z.coerce.number().int().min(1).max(500).default(1),
  isActive: formBoolean,
  sortOrder,
});

export const operatingHoursInputSchema = z
  .object({
    sportId: uuid,
    dayOfWeek,
    openTime: timeOfDay,
    closeTime: timeOfDay,
  })
  .refine((v) => after(v.openTime, v.closeTime), { path: ['closeTime'] });

export const pricingRuleInputSchema = z
  .object({
    sportId: optional(uuid),
    resourceId: optional(uuid),
    dayOfWeek: optional(dayOfWeek),
    startTime: timeOfDay,
    endTime: timeOfDay,
    daypart: z.enum(['peak', 'offpeak']),
    pricePaise: rupees,
    validFrom: optional(isoDate),
    validTo: optional(isoDate),
    isActive: formBoolean,
  })
  .refine((v) => after(v.startTime, v.endTime), { path: ['endTime'] })
  .refine((v) => !v.validFrom || !v.validTo || v.validTo >= v.validFrom, { path: ['validTo'] })
  .refine((v) => v.resourceId === null || v.sportId !== null, { path: ['sportId'] });

export const sessionScheduleInputSchema = z
  .object({
    resourceId: uuid,
    dayOfWeek,
    startTime: timeOfDay,
    endTime: timeOfDay,
    capacity: z.coerce.number().int().min(1).max(500),
    audience: z.enum(SESSION_AUDIENCES),
    lifeguardName: optional(z.string().trim().min(2).max(80)),
  })
  .refine((s) => after(s.startTime, s.endTime), { message: 'invalid_input' });

export const blockInputSchema = z
  .object({
    resourceId: uuid,
    date: isoDate,
    startTime: timeOfDay,
    endTime: timeOfDay,
    reason: z.string().trim().max(200).optional().default(''),
  })
  .refine((v) => after(v.startTime, v.endTime), { path: ['endTime'] });

/** Venue contact details shown on the public site (all optional until the owner fills them). */
export const venueContactSchema = z.object({
  addressEn: optional(z.string().trim().max(300)),
  addressHi: optional(z.string().trim().max(300)),
  phone: optional(phoneSchema),
  whatsapp: optional(phoneSchema),
  email: optional(z.email().max(254)),
  mapsUrl: optional(z.url({ protocol: /^https$/ }).max(500)),
});

/** Allowed ranges for app_settings (README §7.2, §7.4). The DB enforces type and non-negativity. */
export const APP_SETTING_RULES = {
  'booking.window_days.non_member': { kind: 'integer', min: 0, max: 60 },
  'booking.window_days.member': { kind: 'integer', min: 0, max: 60 },
  'booking.max_hours_per_day.non_member': { kind: 'integer', min: 1, max: 24 },
  'booking.max_hours_per_day.member': { kind: 'integer', min: 1, max: 24 },
  'booking.hold_minutes': { kind: 'integer', min: 1, max: 30 },
  'booking.max_active_holds': { kind: 'integer', min: 1, max: 10 },
  'cancellation.free_before_hours': { kind: 'integer', min: 0, max: 168 },
  'no_show.grace_minutes': { kind: 'integer', min: 0, max: 120 },
  'no_show.restrict_threshold': { kind: 'integer', min: 1, max: 50 },
  'no_show.window_days': { kind: 'integer', min: 1, max: 365 },
  'no_show.restrict_days': { kind: 'integer', min: 1, max: 90 },
  'checkin.before_minutes': { kind: 'integer', min: 0, max: 120 },
  'checkin.after_minutes': { kind: 'integer', min: 0, max: 120 },
  'reminders.booking_before_minutes': { kind: 'integer', min: 15, max: 1440 },
  'membership.max_recurring_slots': { kind: 'integer', min: 0, max: 7 },
  'membership.pass_seconds': { kind: 'integer', min: 30, max: 300 },
  'academy.block_horizon_days': { kind: 'integer', min: 7, max: 120 },
  'academy.sibling_discount_percent': { kind: 'integer', min: 0, max: 100 },
  'academy.fee_due_day': { kind: 'integer', min: 1, max: 28 },
  'academy.pickup_code_minutes': { kind: 'integer', min: 5, max: 60 },
  'pricing.price_includes_tax': { kind: 'boolean' },
  'referral.reward_paise': { kind: 'integer', min: 0, max: 100_000 },
} as const;

export type AppSettingKey = keyof typeof APP_SETTING_RULES;

export function isAppSettingKey(key: string): key is AppSettingKey {
  return key in APP_SETTING_RULES;
}

/** Parses a submitted settings form value into the JSON value to store, or null if invalid. */
export function parseAppSettingValue(key: AppSettingKey, raw: unknown): number | boolean | null {
  const rule = APP_SETTING_RULES[key];
  if (rule.kind === 'boolean') return raw === true || raw === 'on' || raw === 'true';
  const parsed = z.coerce.number().int().min(rule.min).max(rule.max).safeParse(raw);
  return parsed.success ? parsed.data : null;
}
