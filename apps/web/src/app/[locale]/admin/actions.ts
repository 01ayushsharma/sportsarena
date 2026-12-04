'use server';

import {
  addDays,
  batchInputSchema,
  blockInputSchema,
  couponInputSchema,
  courtInputSchema,
  dataErrorCode,
  firstIssueCode,
  formatTstzRange,
  isAppSettingKey,
  operatingHoursInputSchema,
  parseAppSettingValue,
  parseBenefit,
  planInputSchema,
  pricingRuleInputSchema,
  roleSchema,
  rupeesToPaise,
  scheduleInputSchema,
  schoolInputSchema,
  sessionScheduleInputSchema,
  sportInputSchema,
  venueContactSchema,
  WALK_IN_METHODS,
  zonedTimeToUtc,
} from '@arena/shared';
import { refresh } from 'next/cache';
import { z } from 'zod';
import type { ActionState } from '@/lib/action-state';
import { getCurrentProfile } from '@/lib/auth';
import { getVenue, isAdmin } from '@/lib/catalogue';
import { createClient } from '@/lib/supabase/server';

const idSchema = z.uuid();

const forbidden: ActionState = { status: 'error', error: 'forbidden' };
const invalid = (error: z.ZodError): ActionState => ({
  status: 'error',
  error: firstIssueCode(error),
});

function result(error: unknown): ActionState {
  if (error) return { status: 'error', error: dataErrorCode(error) };
  refresh();
  return { status: 'ok' };
}

function fields(form: FormData): Record<string, FormDataEntryValue> {
  return Object.fromEntries(form);
}

function optionalId(form: FormData): string | null {
  const parsed = idSchema.safeParse(form.get('id'));
  return parsed.success ? parsed.data : null;
}

// RLS also restricts every write below to admins; this check gives a clear error message.
export async function saveSport(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = sportInputSchema.safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const { slug, nameEn, nameHi, slotMinutes, isActive, sortOrder, bookingMode } = parsed.data;
  const row = {
    slug,
    name_en: nameEn,
    name_hi: nameHi,
    slot_minutes: slotMinutes,
    is_active: isActive,
    sort_order: sortOrder,
    booking_mode: bookingMode,
  };
  const supabase = await createClient();
  const id = optionalId(form);
  if (id) return result((await supabase.from('sports').update(row).eq('id', id)).error);
  const venue = await getVenue();
  return result((await supabase.from('sports').insert({ ...row, venue_id: venue.id })).error);
}

export async function saveCourt(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = courtInputSchema.safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const { sportId, nameEn, nameHi, capacity, isActive, sortOrder } = parsed.data;
  const row = {
    sport_id: sportId,
    name_en: nameEn,
    name_hi: nameHi,
    capacity,
    is_active: isActive,
    sort_order: sortOrder,
  };
  const supabase = await createClient();
  const id = optionalId(form);
  const { error } = id
    ? await supabase.from('resources').update(row).eq('id', id)
    : await supabase.from('resources').insert(row);
  return result(error);
}

export async function saveHours(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const supabase = await createClient();
  const isOpen = form.get('open') === 'on';
  if (!isOpen) {
    const parsed = z
      .object({ sportId: idSchema, dayOfWeek: z.coerce.number().int().min(0).max(6) })
      .safeParse(fields(form));
    if (!parsed.success) return invalid(parsed.error);
    const { error } = await supabase
      .from('operating_hours')
      .delete()
      .eq('sport_id', parsed.data.sportId)
      .eq('day_of_week', parsed.data.dayOfWeek);
    return result(error);
  }
  const parsed = operatingHoursInputSchema.safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const { sportId, dayOfWeek, openTime, closeTime } = parsed.data;
  const { error } = await supabase
    .from('operating_hours')
    .upsert(
      { sport_id: sportId, day_of_week: dayOfWeek, open_time: openTime, close_time: closeTime },
      { onConflict: 'sport_id,day_of_week' },
    );
  return result(error);
}

export async function savePricingRule(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = pricingRuleInputSchema.safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const r = parsed.data;
  const row = {
    sport_id: r.sportId,
    resource_id: r.resourceId,
    day_of_week: r.dayOfWeek,
    start_time: r.startTime,
    end_time: r.endTime,
    daypart: r.daypart,
    price_paise: r.pricePaise,
    valid_from: r.validFrom,
    valid_to: r.validTo,
    is_active: r.isActive,
  };
  const supabase = await createClient();
  const id = optionalId(form);
  const { error } = id
    ? await supabase.from('pricing_rules').update(row).eq('id', id)
    : await supabase.from('pricing_rules').insert(row);
  return result(error);
}

export async function deletePricingRule(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const id = optionalId(form);
  if (!id) return { status: 'error', error: 'invalid_input' };
  const supabase = await createClient();
  return result((await supabase.from('pricing_rules').delete().eq('id', id)).error);
}

export async function saveBlock(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = blockInputSchema.safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const { resourceId, date, startTime, endTime, reason } = parsed.data;
  const { timezone } = await getVenue();
  const range = formatTstzRange({
    start: zonedTimeToUtc(date, startTime, timezone),
    end: zonedTimeToUtc(date, endTime, timezone),
  });
  const supabase = await createClient();
  const { error } = await supabase
    .from('resource_blocks')
    .insert({ resource_id: resourceId, time_range: range, reason: reason || null });
  return result(error);
}

export async function deleteBlock(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const id = optionalId(form);
  if (!id) return { status: 'error', error: 'invalid_input' };
  const supabase = await createClient();
  return result((await supabase.from('resource_blocks').delete().eq('id', id)).error);
}

export async function savePlan(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = planInputSchema.safeParse({ ...fields(form), sportIds: form.getAll('sportIds') });
  if (!parsed.success) return invalid(parsed.error);
  const p = parsed.data;
  const pricePaise = rupeesToPaise(String(form.get('price') ?? ''));
  const overagePaise = rupeesToPaise(String(form.get('overagePrice') ?? '0'));
  if (!pricePaise || overagePaise === null) return { status: 'error', error: 'invalid_input' };
  const benefitConfig =
    p.benefitType === 'included_hours'
      ? { hours: p.benefitValue, overage_price_paise: overagePaise }
      : p.benefitType === 'percent_discount'
        ? { percent: p.benefitValue }
        : { peak_percent: p.benefitValue };
  if (!parseBenefit(p.benefitType, benefitConfig))
    return { status: 'error', error: 'invalid_input' };
  const row = {
    code: p.code,
    name_en: p.nameEn,
    name_hi: p.nameHi,
    duration_days: p.durationDays,
    price_paise: pricePaise,
    benefit_type: p.benefitType,
    benefit_config: benefitConfig,
    max_freeze_days: p.maxFreezeDays,
    allows_recurring: p.allowsRecurring,
    is_active: p.isActive,
    sort_order: p.sortOrder,
    sports: p.sports,
  };
  const supabase = await createClient();
  const id = optionalId(form);
  const { error } = id
    ? await supabase.from('membership_plans').update(row).eq('id', id)
    : await supabase.from('membership_plans').insert(row);
  return result(error);
}

export async function saveBatch(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = batchInputSchema.safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const b = parsed.data;
  const row = {
    sport_id: b.sportId,
    name_en: b.nameEn,
    name_hi: b.nameHi,
    age_min: b.ageMin,
    age_max: b.ageMax,
    level: b.level,
    coach_id: b.coachId,
    capacity: b.capacity,
    monthly_fee_paise: b.monthlyFee,
    girls_only: b.girlsOnly,
    female_staff_confirmed: b.femaleStaffConfirmed,
    is_active: b.isActive,
  };
  const supabase = await createClient();
  const id = optionalId(form);
  const { error } = id
    ? await supabase.from('batches').update(row).eq('id', id)
    : await supabase.from('batches').insert(row);
  return result(error);
}

export async function saveSchedule(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = scheduleInputSchema.safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const s = parsed.data;
  const supabase = await createClient();
  // A trigger turns the schedule into court blocks; clashes with bookings come back as `overlap`.
  const { error } = await supabase.from('batch_schedule').insert({
    batch_id: s.batchId,
    resource_id: s.resourceId,
    day_of_week: s.dayOfWeek,
    start_time: s.startTime,
    end_time: s.endTime,
  });
  return result(error);
}

export async function deleteSchedule(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const id = optionalId(form);
  if (!id) return { status: 'error', error: 'invalid_input' };
  const supabase = await createClient();
  return result((await supabase.from('batch_schedule').delete().eq('id', id)).error);
}

export async function saveSchool(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = schoolInputSchema.safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const s = parsed.data;
  const row = {
    name: s.name,
    code: s.code,
    discount_percent: s.discountPercent,
    is_active: s.isActive,
  };
  const supabase = await createClient();
  const id = optionalId(form);
  const { error } = id
    ? await supabase.from('schools').update(row).eq('id', id)
    : await supabase.from('schools').insert(row);
  return result(error);
}

export async function setCoachVerification(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = z
    .object({
      id: idSchema,
      status: z.enum(['approved', 'rejected']),
      expiresAt: z.union([z.literal(''), z.iso.date()]),
    })
    .safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const supabase = await createClient();
  const { error } = await supabase
    .from('coach_verifications')
    .update({ status: parsed.data.status, expires_at: parsed.data.expiresAt || null })
    .eq('id', parsed.data.id);
  return result(error);
}

export async function reviewIncident(_: ActionState, form: FormData): Promise<ActionState> {
  const profile = await getCurrentProfile();
  if (!profile?.roles.includes('admin')) return forbidden;
  const id = optionalId(form);
  if (!id) return { status: 'error', error: 'invalid_input' };
  const supabase = await createClient();
  const { error } = await supabase
    .from('incident_log')
    .update({ reviewed_by: profile.id, reviewed_at: new Date().toISOString() })
    .eq('id', id);
  return result(error);
}

export async function saveSessionSchedule(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = sessionScheduleInputSchema.safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const s = parsed.data;
  const supabase = await createClient();
  // A trigger creates the bookable sessions for the coming days.
  const { error } = await supabase.from('session_schedule').insert({
    resource_id: s.resourceId,
    day_of_week: s.dayOfWeek,
    start_time: s.startTime,
    end_time: s.endTime,
    capacity: s.capacity,
    audience: s.audience,
    lifeguard_name: s.lifeguardName,
  });
  return result(error);
}

export async function deleteSessionSchedule(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const id = optionalId(form);
  if (!id) return { status: 'error', error: 'invalid_input' };
  const supabase = await createClient();
  return result((await supabase.from('session_schedule').delete().eq('id', id)).error);
}

export async function updateSession(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const id = optionalId(form);
  const lifeguard = String(form.get('lifeguardName') ?? '').trim();
  if (!id) return { status: 'error', error: 'invalid_input' };
  const supabase = await createClient();
  const { error } = await supabase
    .from('sessions')
    .update({ lifeguard_name: lifeguard || null })
    .eq('id', id);
  return result(error);
}

export async function cancelSession(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const id = optionalId(form);
  if (!id) return { status: 'error', error: 'invalid_input' };
  const supabase = await createClient();
  return result((await supabase.rpc('cancel_session', { _session_id: id })).error);
}

export async function saveSetting(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const key = String(form.get('key') ?? '');
  if (!isAppSettingKey(key)) return { status: 'error', error: 'invalid_input' };
  const value = parseAppSettingValue(key, form.get('value') ?? undefined);
  if (value === null) return { status: 'error', error: 'invalid_input' };
  const supabase = await createClient();
  return result((await supabase.from('app_settings').update({ value }).eq('key', key)).error);
}

export async function saveVenueContact(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = venueContactSchema.safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;
  const venue = await getVenue();
  const supabase = await createClient();
  const { error } = await supabase
    .from('venues')
    .update({
      address_en: v.addressEn,
      address_hi: v.addressHi,
      phone: v.phone,
      whatsapp: v.whatsapp,
      email: v.email,
      maps_url: v.mapsUrl,
    })
    .eq('id', venue.id);
  return result(error);
}

export async function recordSchoolPayment(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = z
    .object({
      schoolId: z.uuid(),
      month: z.string().regex(/^\d{4}-\d{2}$/),
      method: z.enum(WALK_IN_METHODS),
      idempotencyKey: z.uuid(),
    })
    .safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const supabase = await createClient();
  const { error } = await supabase.rpc('record_school_payment', {
    _school_id: parsed.data.schoolId,
    _month: `${parsed.data.month}-01`,
    _method: parsed.data.method,
    _idempotency_key: parsed.data.idempotencyKey,
  });
  return result(error);
}

export async function liftRestriction(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const id = idSchema.safeParse(form.get('userId'));
  if (!id.success) return { status: 'error', error: 'invalid_input' };
  const supabase = await createClient();
  return result((await supabase.rpc('lift_restriction', { _user_id: id.data })).error);
}

export async function adjustWallet(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const id = idSchema.safeParse(form.get('userId'));
  const raw = String(form.get('amount') ?? '')
    .trim()
    .replace('−', '-');
  const negative = raw.startsWith('-');
  const paise = rupeesToPaise(negative ? raw.slice(1) : raw);
  if (!id.success || !paise) return { status: 'error', error: 'invalid_amount' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_adjust_wallet', {
    _user_id: id.data,
    _amount_paise: negative ? -paise : paise,
  });
  return result(error);
}

const roleChangeSchema = z.object({ userId: z.uuid(), role: roleSchema });

export async function grantRole(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = roleChangeSchema.safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const supabase = await createClient();
  const { error } = await supabase
    .from('user_roles')
    .upsert(
      { user_id: parsed.data.userId, role: parsed.data.role },
      { onConflict: 'user_id,role', ignoreDuplicates: true },
    );
  return result(error);
}

export async function revokeRole(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = roleChangeSchema.safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const me = await getCurrentProfile();
  // An admin cannot remove their own admin role (avoids locking everyone out).
  if (parsed.data.role === 'admin' && parsed.data.userId === me?.id) return forbidden;
  const supabase = await createClient();
  const { error } = await supabase
    .from('user_roles')
    .delete()
    .eq('user_id', parsed.data.userId)
    .eq('role', parsed.data.role);
  return result(error);
}

export async function saveCoupon(_: ActionState, form: FormData): Promise<ActionState> {
  if (!(await isAdmin())) return forbidden;
  const parsed = couponInputSchema.safeParse(fields(form));
  if (!parsed.success) return invalid(parsed.error);
  const c = parsed.data;
  const { timezone } = await getVenue();
  const row = {
    code: c.code,
    type: c.type,
    value: c.value,
    max_discount_paise: c.maxDiscountPaise,
    min_amount_paise: c.minAmountPaise,
    valid_from: c.validFrom ? zonedTimeToUtc(c.validFrom, '00:00', timezone).toISOString() : null,
    valid_to: c.validTo
      ? zonedTimeToUtc(addDays(c.validTo, 1), '00:00', timezone).toISOString()
      : null,
    usage_limit_total: c.usageLimitTotal,
    usage_limit_per_user: c.usageLimitPerUser,
    audience: c.audience,
    stackable: c.stackable,
    is_active: c.isActive,
  };
  const supabase = await createClient();
  const id = optionalId(form);
  const { error } = id
    ? await supabase.from('coupons').update(row).eq('id', id)
    : await supabase.from('coupons').insert(row);
  return result(error);
}
