import 'server-only';
import type { Database, RosterRow } from '@arena/shared';
import { createClient } from '@/lib/supabase/server';

type Tables = Database['public']['Tables'];
export type BatchRow = Tables['batches']['Row'];
export type ScheduleRow = Tables['batch_schedule']['Row'];
export type ChildRow = Tables['children']['Row'];
export type GuardianRow = Tables['authorised_guardians']['Row'];
export type EnrolmentRow = Tables['enrolments']['Row'];
export type InvoiceRow = Tables['fee_invoices']['Row'];
export type AttendanceRow = Tables['attendance']['Row'];

async function rows<T>(query: PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

/** Active batches for customers; admins and the batch coach also see inactive ones (RLS). */
export async function listBatches(): Promise<BatchRow[]> {
  const supabase = await createClient();
  return rows(supabase.from('batches').select('*').order('age_min').order('name_en'));
}

export async function listSchedules(): Promise<ScheduleRow[]> {
  const supabase = await createClient();
  return rows(supabase.from('batch_schedule').select('*').order('day_of_week').order('start_time'));
}

export async function listMyChildren(userId: string): Promise<ChildRow[]> {
  const supabase = await createClient();
  return rows(supabase.from('children').select('*').eq('parent_id', userId).order('full_name'));
}

export async function listGuardians(childIds: string[]): Promise<GuardianRow[]> {
  if (childIds.length === 0) return [];
  const supabase = await createClient();
  return rows(
    supabase.from('authorised_guardians').select('*').in('child_id', childIds).order('name'),
  );
}

export async function listEnrolments(childIds: string[]): Promise<EnrolmentRow[]> {
  if (childIds.length === 0) return [];
  const supabase = await createClient();
  return rows(
    supabase
      .from('enrolments')
      .select('*')
      .in('child_id', childIds)
      .in('status', ['active', 'paused'])
      .order('start_date'),
  );
}

export async function listInvoices(enrolmentIds: string[]): Promise<InvoiceRow[]> {
  if (enrolmentIds.length === 0) return [];
  const supabase = await createClient();
  return rows(
    supabase
      .from('fee_invoices')
      .select('*')
      .in('enrolment_id', enrolmentIds)
      .order('period_start', { ascending: false })
      .limit(24),
  );
}

export async function listAttendance(enrolmentIds: string[]): Promise<AttendanceRow[]> {
  if (enrolmentIds.length === 0) return [];
  const supabase = await createClient();
  return rows(
    supabase
      .from('attendance')
      .select('*')
      .in('enrolment_id', enrolmentIds)
      .order('session_date', { ascending: false })
      .limit(20),
  );
}

export async function issueChildToken(enrolmentId: string): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('issue_child_token', { _enrolment_id: enrolmentId });
  if (error) throw error;
  return data;
}

export async function getRoster(batchId: string, date: string): Promise<RosterRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('coach_roster', {
    _batch_id: batchId,
    _session_date: date,
  });
  if (error) throw error;
  return data ?? [];
}

export async function getConsentVersion(): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('app_settings')
    .select('value')
    .eq('key', 'academy.consent_version')
    .single();
  if (error) throw error;
  return String(data.value);
}
