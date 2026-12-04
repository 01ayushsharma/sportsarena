'use server';

import {
  ATTENDANCE_STATUSES,
  INCIDENT_SEVERITIES,
  WALK_IN_METHODS,
  childInputSchema,
  dataErrorCode,
  enrolInputSchema,
  feePaymentSchema,
  firstIssueCode,
  guardianInputSchema,
  phoneSchema,
  type ErrorCode,
} from '@arena/shared';
import { refresh } from 'next/cache';
import { z } from 'zod';
import type { ActionState } from '@/lib/action-state';
import { createClient } from '@/lib/supabase/server';

type Failure = { status: 'error'; error: ErrorCode };
const fail = (error: ErrorCode): Failure => ({ status: 'error', error });
const idSchema = z.uuid();

function done(error: unknown): ActionState {
  if (error) return fail(dataErrorCode(error));
  refresh();
  return { status: 'ok' };
}

// ---- Parent -------------------------------------------------------------------

/** RLS sets parent_id to the caller (column default) and only allows their own children. */
export async function addChild(_: ActionState, form: FormData): Promise<ActionState> {
  const parsed = childInputSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(firstIssueCode(parsed.error));
  const c = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.from('children').insert({
    full_name: c.fullName,
    dob: c.dob,
    gender: c.gender,
    school: c.school,
    emergency_contact: c.emergencyContact,
    medical_notes: c.medicalNotes,
  });
  return done(error);
}

export async function addGuardian(_: ActionState, form: FormData): Promise<ActionState> {
  const parsed = guardianInputSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(firstIssueCode(parsed.error));
  const g = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase
    .from('authorised_guardians')
    .insert({ child_id: g.childId, name: g.name, phone: g.phone, relation: g.relation });
  return done(error);
}

export async function removeGuardian(_: ActionState, form: FormData): Promise<ActionState> {
  const id = idSchema.safeParse(form.get('id'));
  if (!id.success) return fail('invalid_input');
  const supabase = await createClient();
  return done((await supabase.from('authorised_guardians').delete().eq('id', id.data)).error);
}

export async function enrolChild(_: ActionState, form: FormData): Promise<ActionState> {
  const parsed = enrolInputSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(firstIssueCode(parsed.error));
  const e = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc('enrol_child', {
    _batch_id: e.batchId,
    _child_id: e.childId,
    _school_code: e.schoolCode,
    // The version shown on the form; the database rejects a stale one.
    _consent_version: String(form.get('consentVersion') ?? ''),
    _photo_consent: e.photoConsent,
  });
  return done(error);
}

export async function stopEnrolment(_: ActionState, form: FormData): Promise<ActionState> {
  const id = idSchema.safeParse(form.get('id'));
  if (!id.success) return fail('invalid_input');
  const supabase = await createClient();
  return done((await supabase.rpc('cancel_enrolment', { _enrolment_id: id.data })).error);
}

export async function payFeeFromWallet(_: ActionState, form: FormData): Promise<ActionState> {
  const parsed = feePaymentSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(firstIssueCode(parsed.error));
  const supabase = await createClient();
  const { error } = await supabase.rpc('pay_fee_with_wallet', {
    _invoice_id: parsed.data.invoiceId,
    _amount: parsed.data.amount,
  });
  return done(error);
}

// ---- Coach --------------------------------------------------------------------

const attendanceSchema = z.object({
  enrolmentId: z.uuid(),
  date: z.iso.date(),
  status: z.enum(ATTENDANCE_STATUSES),
  note: z.string().trim().max(500).optional(),
});

export async function markAttendance(_: ActionState, form: FormData): Promise<ActionState> {
  const parsed = attendanceSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(firstIssueCode(parsed.error));
  const a = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc('mark_attendance', {
    _enrolment_id: a.enrolmentId,
    _session_date: a.date,
    _status: a.status,
    _note: a.note || null,
  });
  return done(error);
}

export async function recordPickup(_: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z
    .object({ attendanceId: z.uuid(), guardianId: z.uuid() })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail('invalid_input');
  const supabase = await createClient();
  const { error } = await supabase.rpc('record_pickup', {
    _attendance_id: parsed.data.attendanceId,
    _guardian_id: parsed.data.guardianId,
  });
  return done(error);
}

/** Someone not on the pickup list: the parent gets a one-time code to pass on. */
export async function requestUnknownPickup(input: {
  attendanceId: string;
  name: string;
  phone: string;
}): Promise<{ status: 'ok'; requestId: string } | Failure> {
  const parsed = z
    .object({ attendanceId: z.uuid(), name: z.string().trim().min(2).max(80), phone: phoneSchema })
    .safeParse(input);
  if (!parsed.success) return fail(firstIssueCode(parsed.error));
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('request_unknown_pickup', {
    _attendance_id: parsed.data.attendanceId,
    _person_name: parsed.data.name,
    _person_phone: parsed.data.phone,
  });
  if (error || !data) return fail(dataErrorCode(error));
  return { status: 'ok', requestId: data };
}

export async function confirmUnknownPickup(input: {
  requestId: string;
  code: string;
}): Promise<{ status: 'ok' } | Failure> {
  const parsed = z
    .object({
      requestId: z.uuid(),
      code: z
        .string()
        .trim()
        .regex(/^\d{6}$/),
    })
    .safeParse(input);
  if (!parsed.success) return fail('pickup_code_invalid');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('confirm_unknown_pickup', {
    _request_id: parsed.data.requestId,
    _code: parsed.data.code,
  });
  if (error) return fail(dataErrorCode(error));
  if (!data) return fail('pickup_code_invalid');
  refresh();
  return { status: 'ok' };
}

export async function reportIncident(_: ActionState, form: FormData): Promise<ActionState> {
  const parsed = z
    .object({
      enrolmentId: z.uuid(),
      description: z.string().trim().min(5).max(2000),
      severity: z.enum(INCIDENT_SEVERITIES),
    })
    .safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail('invalid_input');
  const supabase = await createClient();
  const { error } = await supabase.rpc('report_incident', {
    _enrolment_id: parsed.data.enrolmentId,
    _description: parsed.data.description,
    _severity: parsed.data.severity,
  });
  return done(error);
}

export async function scanChild(
  token: string,
): Promise<{ status: 'ok'; childName: string } | Failure> {
  if (token.length > 700) return fail('invalid_token');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('scan_child_token', { _token: token });
  const row = data?.[0];
  if (error || !row) return fail(dataErrorCode(error));
  refresh();
  return { status: 'ok', childName: row.child_name };
}

// ---- Counter ------------------------------------------------------------------

export async function findDues(phone: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('find_due_invoices', { _parent_phone: phone });
  if (error) return fail(dataErrorCode(error));
  return { status: 'ok' as const, rows: data ?? [] };
}

export async function collectFee(input: {
  invoiceId: string;
  amount: string;
  method: string;
  idempotencyKey: string;
}): Promise<ActionState> {
  const parsed = feePaymentSchema
    .extend({ method: z.enum(WALK_IN_METHODS), idempotencyKey: z.uuid() })
    .safeParse(input);
  if (!parsed.success) return fail(firstIssueCode(parsed.error));
  const supabase = await createClient();
  const { error } = await supabase.rpc('record_fee_at_counter', {
    _invoice_id: parsed.data.invoiceId,
    _amount: parsed.data.amount,
    _method: parsed.data.method,
    _idempotency_key: parsed.data.idempotencyKey,
  });
  return done(error);
}
