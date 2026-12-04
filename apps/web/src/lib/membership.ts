import 'server-only';
import type { Database } from '@arena/shared';
import { createClient } from '@/lib/supabase/server';

type Tables = Database['public']['Tables'];
export type PlanRow = Tables['membership_plans']['Row'];
export type MembershipRow = Tables['memberships']['Row'];
export type RecurringSlotRow = Tables['recurring_slots']['Row'];

/** Active plans for customers; admins (RLS) also see inactive ones. */
export async function listPlans(): Promise<PlanRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('membership_plans')
    .select('*')
    .order('sort_order')
    .order('price_paise');
  if (error) throw error;
  return data ?? [];
}

export async function listMyMemberships(userId: string): Promise<MembershipRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('memberships')
    .select('*')
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('start_date');
  if (error) throw error;
  return data ?? [];
}

/** The membership giving benefits today (mirrors `private.membership_on`). */
export function membershipOn(memberships: MembershipRow[], day: string): MembershipRow | null {
  return (
    memberships.find(
      (m) =>
        m.start_date !== null &&
        m.end_date !== null &&
        m.start_date <= day &&
        day <= m.end_date &&
        !(m.freeze_from && m.freeze_until && m.freeze_from <= day && day <= m.freeze_until),
    ) ?? null
  );
}

/** Minutes of included time already committed (mirrors `private.included_minutes_used`). */
export async function includedMinutesUsed(membershipId: string): Promise<number> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('bookings')
    .select('member_covered_minutes, status, hold_expires_at')
    .eq('membership_id', membershipId)
    .in('status', ['held', 'confirmed', 'checked_in', 'completed', 'no_show']);
  if (error) throw error;
  const now = Date.now();
  return (data ?? [])
    .filter(
      (b) => b.status !== 'held' || (b.hold_expires_at && Date.parse(b.hold_expires_at) > now),
    )
    .reduce((sum, b) => sum + b.member_covered_minutes, 0);
}

export async function listMyRecurringSlots(userId: string): Promise<RecurringSlotRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('recurring_slots')
    .select('*')
    .eq('user_id', userId)
    .eq('is_active', true)
    .order('day_of_week');
  if (error) throw error;
  return data ?? [];
}
