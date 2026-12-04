import 'server-only';
import type { CustomerRow, DailyReportRow, Database } from '@arena/shared';
import { createClient } from '@/lib/supabase/server';

type Tables = Database['public']['Tables'];
export type CouponRow = Tables['coupons']['Row'];
export type AuditRow = Tables['audit_log']['Row'];

export async function getDailyReport(from: string, to: string): Promise<DailyReportRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_daily_report', { _from: from, _to: to });
  if (error) throw error;
  return data;
}

export async function getHourlyFill(from: string, to: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_hourly_fill', { _from: from, _to: to });
  if (error) throw error;
  return data;
}

export async function findCustomers(query: string): Promise<CustomerRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_find_customers', { _query: query });
  if (error) throw error;
  return data;
}

export async function countActiveMembers(today: string): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from('memberships')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'active')
    .lte('start_date', today)
    .gte('end_date', today);
  if (error) throw error;
  return count ?? 0;
}

export async function listCoupons(): Promise<(CouponRow & { uses: number })[]> {
  const supabase = await createClient();
  const [coupons, redemptions] = await Promise.all([
    supabase.from('coupons').select('*').order('created_at', { ascending: false }),
    supabase.from('coupon_redemptions').select('coupon_id'),
  ]);
  if (coupons.error) throw coupons.error;
  if (redemptions.error) throw redemptions.error;
  const uses = new Map<string, number>();
  for (const r of redemptions.data) uses.set(r.coupon_id, (uses.get(r.coupon_id) ?? 0) + 1);
  return coupons.data.map((c) => ({ ...c, uses: uses.get(c.id) ?? 0 }));
}

export const AUDIT_PAGE_SIZE = 50;

export async function listAudit(entity: string | null, before: string | null): Promise<AuditRow[]> {
  const supabase = await createClient();
  let query = supabase
    .from('audit_log')
    .select('*')
    .order('at', { ascending: false })
    .limit(AUDIT_PAGE_SIZE);
  if (entity) query = query.eq('entity', entity);
  if (before) query = query.lt('at', before);
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function listProfileNames(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, phone')
    .in('id', ids);
  if (error) throw error;
  return new Map(data.map((p) => [p.id, p.full_name ?? p.phone ?? p.id]));
}
