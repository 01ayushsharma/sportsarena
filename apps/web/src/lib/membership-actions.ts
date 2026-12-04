'use server';

import {
  dataErrorCode,
  firstIssueCode,
  freezeInputSchema,
  recurringInputSchema,
  type ErrorCode,
} from '@arena/shared';
import { refresh } from 'next/cache';
import { z } from 'zod';
import type { ActionState } from '@/lib/action-state';
import { createClient } from '@/lib/supabase/server';

type Failure = { status: 'error'; error: ErrorCode };
const fail = (error: ErrorCode): Failure => ({ status: 'error', error });
const idSchema = z.uuid();

/** Creates a pending membership for the plan; payment (wallet or Razorpay) activates it. */
export async function startMembershipPurchase(
  planId: string,
): Promise<{ status: 'ok'; membershipId: string } | Failure> {
  if (!idSchema.safeParse(planId).success) return fail('invalid_input');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('start_membership_purchase', { _plan_id: planId });
  if (error || !data) return fail(dataErrorCode(error));
  return { status: 'ok', membershipId: data };
}

/** Short-lived signed member-pass token, or null when there is no active membership. */
export async function issueMemberPass(): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('issue_member_pass', {});
  return error ? null : data;
}

export async function buyMembershipWithWallet(membershipId: string): Promise<ActionState> {
  if (!idSchema.safeParse(membershipId).success) return fail('invalid_input');
  const supabase = await createClient();
  const { error } = await supabase.rpc('buy_membership_with_wallet', {
    _membership_id: membershipId,
  });
  if (error) return fail(dataErrorCode(error));
  refresh();
  return { status: 'ok' };
}

export async function freezeMembership(_: ActionState, form: FormData): Promise<ActionState> {
  const parsed = freezeInputSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(firstIssueCode(parsed.error));
  const supabase = await createClient();
  const { error } = await supabase.rpc('freeze_membership', {
    _membership_id: parsed.data.membershipId,
    _from: parsed.data.from,
    _days: parsed.data.days,
  });
  if (error) return fail(dataErrorCode(error));
  refresh();
  return { status: 'ok' };
}

export async function addRecurringSlot(_: ActionState, form: FormData): Promise<ActionState> {
  const parsed = recurringInputSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(firstIssueCode(parsed.error));
  if (parsed.data.overMidnight) return fail('outside_hours');
  const supabase = await createClient();
  const { error } = await supabase.rpc('create_recurring_slot', {
    _resource_id: parsed.data.resourceId,
    _day_of_week: parsed.data.dayOfWeek,
    _start_time: parsed.data.startTime,
    _end_time: parsed.data.endTime,
  });
  if (error) return fail(dataErrorCode(error));
  refresh();
  return { status: 'ok' };
}

export async function stopRecurringSlot(_: ActionState, form: FormData): Promise<ActionState> {
  const id = idSchema.safeParse(form.get('id'));
  if (!id.success) return fail('invalid_input');
  const supabase = await createClient();
  const { error } = await supabase.rpc('cancel_recurring_slot', { _slot_id: id.data });
  if (error) return fail(dataErrorCode(error));
  refresh();
  return { status: 'ok' };
}
