'use server';

import {
  closeCashSessionSchema,
  counterSeatsSchema,
  dataErrorCode,
  firstIssueCode,
  formatPaise,
  formatMessage,
  getMessages,
  isLocale,
  openCashSessionSchema,
  phoneSchema,
  queuedScanSchema,
  walkInSchema,
  WALK_IN_METHODS,
  type CheckInOutcome,
  type CounterBooking,
  type ErrorCode,
} from '@arena/shared';
import { refresh } from 'next/cache';
import { z } from 'zod';
import type { ActionState } from '@/lib/action-state';
import { isStaff } from '@/lib/booking';
import { createClient } from '@/lib/supabase/server';

export type StaffActionState = ActionState | { status: 'done'; message: string };
const fail = (error: ErrorCode): StaffActionState => ({ status: 'error', error });

function localeOf(form: FormData) {
  const raw = form.get('locale');
  return isLocale(raw) ? raw : 'hi';
}

// The RPCs re-check the staff role; this only short-circuits with a clear message.
export async function openCashSession(
  _: StaffActionState,
  form: FormData,
): Promise<StaffActionState> {
  if (!(await isStaff())) return fail('forbidden');
  const parsed = openCashSessionSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(firstIssueCode(parsed.error));
  const supabase = await createClient();
  const { error } = await supabase.rpc('open_cash_session', {
    _opening_float_paise: parsed.data.openingFloat,
  });
  if (error) return fail(dataErrorCode(error));
  refresh();
  return { status: 'ok' };
}

export async function closeCashSession(
  _: StaffActionState,
  form: FormData,
): Promise<StaffActionState> {
  if (!(await isStaff())) return fail('forbidden');
  const parsed = closeCashSessionSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(firstIssueCode(parsed.error));
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('close_cash_session', {
    _counted_cash_paise: parsed.data.countedCash,
    _note: parsed.data.note,
  });
  const summary = data?.[0];
  if (error || !summary) return fail(dataErrorCode(error));
  const locale = localeOf(form);
  refresh();
  return {
    status: 'done',
    message: formatMessage(getMessages(locale).staff.closedSummary, {
      expected: formatPaise(summary.expected_cash_paise, locale),
      counted: formatPaise(summary.counted_cash_paise, locale),
      variance: formatPaise(summary.variance_paise, locale),
    }),
  };
}

export async function createWalkIn(_: StaffActionState, form: FormData): Promise<StaffActionState> {
  if (!(await isStaff())) return fail('forbidden');
  const parsed = walkInSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(firstIssueCode(parsed.error));
  const w = parsed.data;
  const endsAt = new Date(new Date(w.startsAt).getTime() + w.hours * 3_600_000).toISOString();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('create_walk_in_booking', {
    _resource_id: w.resourceId,
    _starts_at: w.startsAt,
    _ends_at: endsAt,
    _customer_name: w.customerName,
    _customer_phone: w.customerPhone,
    _method: w.method,
    _idempotency_key: w.idempotencyKey,
    _amount_paise: w.amount,
  });
  const created = data?.[0];
  if (error || !created) return fail(dataErrorCode(error));
  refresh();
  return {
    status: 'done',
    message: formatMessage(getMessages(localeOf(form)).staff.created, { code: created.qr_secret }),
  };
}

type Failure = { status: 'error'; error: ErrorCode };
const failure = (error: ErrorCode): Failure => ({ status: 'error', error });
const idSchema = z.uuid();

export async function sellPoolSeats(
  _: StaffActionState,
  form: FormData,
): Promise<StaffActionState> {
  if (!(await isStaff())) return fail('forbidden');
  const parsed = counterSeatsSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(firstIssueCode(parsed.error));
  const s = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('sell_session_seats_at_counter', {
    _session_id: s.sessionId,
    _seats: s.seats,
    _customer_name: s.customerName,
    _customer_phone: s.customerPhone,
    _method: s.method,
    _idempotency_key: s.idempotencyKey,
    _amount_paise: s.amount,
  });
  const sold = data?.[0];
  if (error || !sold) return fail(dataErrorCode(error));
  refresh();
  return {
    status: 'done',
    message: formatMessage(getMessages(localeOf(form)).staff.created, { code: sold.qr_secret }),
  };
}

const sellSchema = z.object({
  phone: phoneSchema,
  planId: z.uuid(),
  method: z.enum(WALK_IN_METHODS),
  idempotencyKey: z.uuid(),
});

export async function sellMembership(
  _: StaffActionState,
  form: FormData,
): Promise<StaffActionState> {
  if (!(await isStaff())) return fail('forbidden');
  const parsed = sellSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(firstIssueCode(parsed.error));
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('sell_membership_at_counter', {
    _customer_phone: parsed.data.phone,
    _plan_id: parsed.data.planId,
    _method: parsed.data.method,
    _idempotency_key: parsed.data.idempotencyKey,
  });
  const sold = data?.[0];
  if (error || !sold) return fail(dataErrorCode(error));
  const locale = localeOf(form);
  refresh();
  return {
    status: 'done',
    message: formatMessage(getMessages(locale).staff.sold, {
      from: sold.start_date,
      to: sold.end_date,
    }),
  };
}

export async function searchCounter(
  query: string,
): Promise<{ status: 'ok'; rows: CounterBooking[] } | Failure> {
  const parsed = z.string().trim().max(80).safeParse(query);
  if (!parsed.success) return failure('invalid_input');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('find_checkin_bookings', { _query: parsed.data });
  if (error) return failure(dataErrorCode(error));
  return { status: 'ok', rows: data ?? [] };
}

/** Every token is sent to the database, even malformed ones, so the attempt is logged. */
export async function checkInByToken(
  token: string,
  scannedAt?: string,
): Promise<{ status: 'ok'; outcome: CheckInOutcome } | Failure> {
  const parsed = queuedScanSchema.safeParse({
    token,
    scannedAt: scannedAt ?? new Date().toISOString(),
  });
  if (!parsed.success) return failure('invalid_input');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('verify_checkin_token', {
    _token: parsed.data.token,
    _scanned_at: scannedAt ? parsed.data.scannedAt : null,
  });
  const outcome = data?.[0];
  if (error || !outcome) return failure(dataErrorCode(error));
  return { status: 'ok', outcome };
}

export async function verifyMemberPass(token: string): Promise<
  | {
      status: 'ok';
      valid: boolean;
      name: string | null;
      planEn: string | null;
      planHi: string | null;
      endDate: string | null;
    }
  | Failure
> {
  if (token.length > 700) return failure('invalid_token');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('verify_member_pass', { _token: token });
  const row = data?.[0];
  if (error || !row) return failure(dataErrorCode(error));
  return {
    status: 'ok',
    valid: row.valid,
    name: row.full_name,
    planEn: row.plan_en,
    planHi: row.plan_hi,
    endDate: row.end_date,
  };
}

export async function checkInManually(
  bookingId: string,
): Promise<{ status: 'ok'; outcome: CheckInOutcome } | Failure> {
  if (!idSchema.safeParse(bookingId).success) return failure('invalid_input');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('check_in_booking', { _booking_id: bookingId });
  const outcome = data?.[0];
  if (error || !outcome) return failure(dataErrorCode(error));
  return { status: 'ok', outcome };
}

export async function markNoShow(
  bookingId: string,
): Promise<{ status: 'ok'; result: 'no_show' | 'restricted' } | Failure> {
  if (!idSchema.safeParse(bookingId).success) return failure('invalid_input');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('mark_no_show', { _booking_id: bookingId });
  if (error) return failure(dataErrorCode(error));
  return { status: 'ok', result: data };
}
