import { z } from 'zod';
import type { ErrorCode } from './auth';
import { phoneSchema } from './auth';
import { rupeesToPaise } from './money';

export const ATTENDANCE_STATUSES = ['present', 'late', 'absent', 'excused'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const BATCH_LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
export type BatchLevel = (typeof BATCH_LEVELS)[number];

export const GENDERS = ['female', 'male', 'other'] as const;
export type Gender = (typeof GENDERS)[number];

export const INCIDENT_SEVERITIES = ['low', 'medium', 'high'] as const;

/** Whole years on `on` (both YYYY-MM-DD), matching Postgres `age()` used for eligibility. */
export function ageOn(dob: string, on: string): number {
  const [by, bm, bd] = dob.split('-').map(Number) as [number, number, number];
  const [y, m, d] = on.split('-').map(Number) as [number, number, number];
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

/** One row of `coach_roster`. */
export type RosterRow = {
  enrolment_id: string;
  child_name: string;
  age: number;
  medical_notes: string | null;
  emergency_contact: string;
  attendance_id: string | null;
  status: AttendanceStatus | null;
  note: string | null;
  picked_up_at: string | null;
  picked_up_by: string | null;
  /** Listed guardian, or the person verified with the parent's one-time code. */
  pickup_name: string | null;
  guardians: { id: string; name: string; relation: string; phone: string }[];
};

const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min, 'invalid_input' satisfies ErrorCode)
    .max(max, 'invalid_input' satisfies ErrorCode);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'invalid_input' satisfies ErrorCode)
    .transform((v) => v || null);
const checkbox = z
  .string()
  .optional()
  .transform((v) => v === 'on');

export const childInputSchema = z.object({
  fullName: text(2, 80),
  dob: z.iso.date('invalid_input' satisfies ErrorCode),
  gender: z.enum(GENDERS),
  school: optionalText(120),
  emergencyContact: phoneSchema,
  medicalNotes: optionalText(1000),
});

export const guardianInputSchema = z.object({
  childId: z.uuid(),
  name: text(2, 80),
  phone: phoneSchema,
  relation: text(2, 40),
});

export const enrolInputSchema = z.object({
  batchId: z.uuid(),
  childId: z.uuid(),
  schoolCode: optionalText(20),
  consent: z.literal('on', { error: 'consent_required' satisfies ErrorCode }),
  photoConsent: checkbox,
});

const rupees = z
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

export const feePaymentSchema = z.object({ invoiceId: z.uuid(), amount: rupees });

export const batchInputSchema = z
  .object({
    sportId: z.uuid(),
    nameEn: text(2, 80),
    nameHi: text(2, 80),
    ageMin: z.coerce.number().int().min(3).max(25),
    ageMax: z.coerce.number().int().min(3).max(25),
    level: z.enum(BATCH_LEVELS),
    coachId: z.union([z.literal('').transform(() => null), z.uuid()]),
    capacity: z.coerce.number().int().min(1).max(100),
    monthlyFee: rupees,
    girlsOnly: checkbox,
    femaleStaffConfirmed: checkbox,
    isActive: checkbox,
  })
  .refine((b) => b.ageMax >= b.ageMin, { message: 'invalid_input' satisfies ErrorCode })
  .refine((b) => !b.girlsOnly || b.femaleStaffConfirmed, {
    message: 'female_staff_required' satisfies ErrorCode,
  });

export const scheduleInputSchema = z
  .object({
    batchId: z.uuid(),
    resourceId: z.uuid(),
    dayOfWeek: z.coerce.number().int().min(0).max(6),
    startTime: z.string().regex(/^\d{2}:\d{2}$/, 'invalid_input' satisfies ErrorCode),
    endTime: z.string().regex(/^\d{2}:\d{2}$/, 'invalid_input' satisfies ErrorCode),
  })
  .refine((s) => s.endTime > s.startTime, { message: 'invalid_input' satisfies ErrorCode });

export const schoolInputSchema = z.object({
  name: text(2, 120),
  code: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9]{3,20}$/, 'invalid_input' satisfies ErrorCode)),
  discountPercent: z.coerce.number().int().min(0).max(100),
  isActive: checkbox,
});
