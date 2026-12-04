'use server';

import {
  couponCodeSchema,
  dataErrorCode,
  firstIssueCode,
  holdRequestSchema,
  isLocale,
  type ErrorCode,
} from '@arena/shared';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import type { ActionState } from '@/lib/action-state';
import { localizedPath } from '@/lib/routes';
import { createClient } from '@/lib/supabase/server';

const idSchema = z.uuid();
type Failure = { status: 'error'; error: ErrorCode };
const fail = (error: ErrorCode): Failure => ({ status: 'error', error });

/** Holds the chosen slots and moves to checkout. The DB re-validates everything. */
export async function holdSlots(input: {
  locale: string;
  resourceId: string;
  startsAt: string;
  endsAt: string;
}): Promise<Failure> {
  const parsed = holdRequestSchema.safeParse(input);
  if (!parsed.success || !isLocale(input.locale)) return fail('invalid_input');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('hold_booking', {
    _resource_id: parsed.data.resourceId,
    _starts_at: parsed.data.startsAt,
    _ends_at: parsed.data.endsAt,
  });
  const bookingId = data?.[0]?.booking_id;
  if (error || !bookingId) return fail(dataErrorCode(error));
  redirect(localizedPath(input.locale, `/checkout/${bookingId}`));
}

/** Holds seats in a capacity session (pool); checkout is the same as for courts. */
export async function holdSessionSeats(input: {
  locale: string;
  sessionId: string;
  seats: number;
  declaration: boolean;
}): Promise<Failure> {
  const parsed = z
    .object({
      sessionId: z.uuid(),
      seats: z.number().int().min(1).max(20),
      declaration: z.boolean(),
    })
    .safeParse(input);
  if (!parsed.success || !isLocale(input.locale)) return fail('invalid_input');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('hold_session_seats', {
    _session_id: parsed.data.sessionId,
    _seats: parsed.data.seats,
    _declaration: parsed.data.declaration,
  });
  const bookingId = data?.[0]?.booking_id;
  if (error || !bookingId) return fail(dataErrorCode(error));
  redirect(localizedPath(input.locale, `/checkout/${bookingId}`));
}

export async function applyCoupon(_: ActionState, form: FormData): Promise<ActionState> {
  const bookingId = idSchema.safeParse(form.get('bookingId'));
  const code = couponCodeSchema.safeParse(form.get('code') ?? '');
  if (!bookingId.success) return fail('invalid_input');
  if (!code.success) return fail(firstIssueCode(code.error));
  const supabase = await createClient();
  const { error } = await supabase.rpc('apply_coupon', {
    _booking_id: bookingId.data,
    _code: form.get('remove') ? null : code.data || null,
  });
  if (error) return fail(dataErrorCode(error));
  refresh();
  return { status: 'ok' };
}

export async function payWithWallet(bookingId: string): Promise<ActionState> {
  if (!idSchema.safeParse(bookingId).success) return fail('invalid_input');
  const supabase = await createClient();
  const { error } = await supabase.rpc('pay_booking_with_wallet', { _booking_id: bookingId });
  if (error) return fail(dataErrorCode(error));
  refresh();
  return { status: 'ok' };
}

/** Customer cancellation (or releasing a hold). Returns the wallet refund in paise. */
export async function cancelBooking(
  bookingId: string,
): Promise<{ status: 'ok'; refundPaise: number } | Failure> {
  if (!idSchema.safeParse(bookingId).success) return fail('invalid_input');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('cancel_booking', { _booking_id: bookingId });
  if (error) return fail(dataErrorCode(error));
  refresh();
  return { status: 'ok', refundPaise: data };
}
