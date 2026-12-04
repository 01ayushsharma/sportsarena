'use server';

import { dataErrorCode } from '@arena/shared';
import { refresh } from 'next/cache';
import { z } from 'zod';
import type { ActionState } from '@/lib/action-state';
import { createClient } from '@/lib/supabase/server';

const referralCodeSchema = z
  .string()
  .trim()
  .min(4)
  .max(20)
  .regex(/^[A-Za-z0-9]+$/);

/** Saves a friend's referral code; the DB checks eligibility and pays credit later. */
export async function applyReferralCode(_: ActionState, form: FormData): Promise<ActionState> {
  const code = referralCodeSchema.safeParse(form.get('code'));
  if (!code.success) return { status: 'error', error: 'referral_invalid' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('apply_referral_code', { _code: code.data });
  if (error) return { status: 'error', error: dataErrorCode(error) };
  refresh();
  return { status: 'ok' };
}
