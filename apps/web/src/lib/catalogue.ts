import 'server-only';
import type { Database, PricingRule } from '@arena/shared';
import { getCurrentProfile } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

type Tables = Database['public']['Tables'];
export type Sport = Tables['sports']['Row'];
export type Court = Tables['resources']['Row'];
export type OperatingHours = Tables['operating_hours']['Row'];
export type PricingRuleRow = Tables['pricing_rules']['Row'];
export type BlockRow = Tables['resource_blocks']['Row'];
export type Venue = Tables['venues']['Row'];

export async function isAdmin(): Promise<boolean> {
  const profile = await getCurrentProfile();
  return Boolean(profile?.roles.includes('admin'));
}

async function rows<T>(query: PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

export async function getVenue(): Promise<Venue> {
  const supabase = await createClient();
  const { data, error } = await supabase.from('venues').select('*').limit(1).single();
  if (error) throw error;
  return data;
}

export async function listSports(): Promise<Sport[]> {
  const supabase = await createClient();
  return rows(supabase.from('sports').select('*').order('sort_order').order('name_en'));
}

export async function listCourts(): Promise<Court[]> {
  const supabase = await createClient();
  return rows(supabase.from('resources').select('*').order('sort_order').order('name_en'));
}

export async function listOperatingHours(): Promise<OperatingHours[]> {
  const supabase = await createClient();
  return rows(supabase.from('operating_hours').select('*').order('day_of_week'));
}

export async function listPricingRules(): Promise<PricingRuleRow[]> {
  const supabase = await createClient();
  return rows(
    supabase
      .from('pricing_rules')
      .select('*')
      .order('sport_id', { nullsFirst: true })
      .order('start_time'),
  );
}

export async function listBlocks(range: string): Promise<BlockRow[]> {
  const supabase = await createClient();
  return rows(supabase.from('resource_blocks').select('*').overlaps('time_range', range));
}

export async function listSettings() {
  const supabase = await createClient();
  return rows(supabase.from('app_settings').select('key, value').order('key'));
}

export function toPricingRule(row: PricingRuleRow): PricingRule {
  return {
    id: row.id,
    sportId: row.sport_id,
    resourceId: row.resource_id,
    dayOfWeek: row.day_of_week,
    startTime: row.start_time,
    endTime: row.end_time,
    daypart: row.daypart,
    pricePaise: row.price_paise,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    isActive: row.is_active,
  };
}
