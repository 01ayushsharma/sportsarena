import 'server-only';
import type { AvailabilitySlot, CounterBooking, Database, SessionSlot } from '@arena/shared';
import { getCurrentProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

type Tables = Database['public']['Tables'];
export type BookingRow = Tables['bookings']['Row'];
export type CashSession = Tables['cash_sessions']['Row'];

export async function isStaff(): Promise<boolean> {
  const profile = await getCurrentProfile();
  return Boolean(profile?.roles.some((role) => role === 'staff' || role === 'admin'));
}

/** Integer app setting via the public `setting_int` RPC (never hard-coded in the app). */
export async function getSettingInt(key: string): Promise<number> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('setting_int', { _key: key });
  if (error) throw error;
  return data;
}

export async function getAvailability(sportId: string, date: string): Promise<AvailabilitySlot[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_availability', {
    _sport_id: sportId,
    _date: date,
  });
  if (error) throw error;
  return data ?? [];
}

/** Pool-style sessions with seats left and the per-person price. */
export async function getSessionAvailability(
  sportId: string,
  date: string,
): Promise<SessionSlot[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_session_availability', {
    _sport_id: sportId,
    _date: date,
  });
  if (error) throw error;
  return data ?? [];
}

/** RLS limits this to the caller's own bookings (or all, for staff). */
export async function getBooking(id: string): Promise<BookingRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from('bookings').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

/** Signed check-in token (HMAC in Postgres); only for the owner's confirmed booking. */
export async function issueCheckinToken(bookingId: string): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('issue_checkin_token', { _booking_id: bookingId });
  if (error) throw error;
  return data;
}

export async function findCounterBookings(query = ''): Promise<CounterBooking[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('find_checkin_bookings', { _query: query });
  if (error) throw error;
  return data ?? [];
}

export async function listMyBookings(userId: string): Promise<BookingRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('bookings')
    .select('*')
    .eq('user_id', userId)
    .neq('status', 'expired')
    .order('time_range', { ascending: false })
    .limit(100);
  if (error) throw error;
  return data ?? [];
}

export async function listBookingsInRange(range: string): Promise<BookingRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('bookings')
    .select('*')
    .overlaps('time_range', range)
    .in('status', ['held', 'confirmed', 'checked_in', 'completed', 'no_show'])
    .order('time_range');
  if (error) throw error;
  return data ?? [];
}

export async function hasPaidPayment(bookingId: string): Promise<boolean> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from('payments')
    .select('id', { count: 'exact', head: true })
    .eq('booking_id', bookingId)
    .eq('status', 'paid');
  if (error) throw error;
  return (count ?? 0) > 0;
}

export async function getWalletBalance(): Promise<number> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('wallet_balance', {});
  if (error) throw error;
  return data;
}

export async function getOpenCashSession(userId: string): Promise<CashSession | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('cash_sessions')
    .select('*')
    .eq('opened_by', userId)
    .is('closed_at', null)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function getCashCollected(sessionId: string): Promise<number> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('payments')
    .select('amount_paise')
    .eq('cash_session_id', sessionId)
    .eq('method', 'cash')
    .eq('status', 'paid');
  if (error) throw error;
  return (data ?? []).reduce((sum, p) => sum + p.amount_paise, 0);
}
