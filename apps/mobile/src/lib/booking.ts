import {
  ERROR_CODES,
  LOCALE_TAGS,
  minutesToTime,
  toLocalDateTime,
  weekdayName,
  type ErrorCode,
  type Locale,
} from '@arena/shared';
import { supabase } from '@/lib/supabase';

export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';

export function formatClock(iso: string | Date, timeZone: string): string {
  return minutesToTime(toLocalDateTime(new Date(iso), timeZone).minutes);
}

/** "Mon 27-10" style label for a local ISO date. */
export function shortDayLabel(date: string, locale: Locale): string {
  const weekday = weekdayName(new Date(`${date}T00:00:00Z`).getUTCDay(), LOCALE_TAGS[locale]);
  return `${weekday} ${date.slice(8, 10)}-${date.slice(5, 7)}`;
}

export async function settingInt(key: string): Promise<number | null> {
  const { data, error } = await supabase.rpc('setting_int', { _key: key });
  return error ? null : data;
}

/** Edge Function errors carry `{ code }` in the JSON body; anything else is a network problem. */
export async function errorFromFunction(error: unknown): Promise<ErrorCode> {
  const context = (error as { context?: unknown } | null)?.context;
  if (context instanceof Response) {
    try {
      const body = (await context.json()) as { code?: unknown };
      return typeof body.code === 'string' && (ERROR_CODES as readonly string[]).includes(body.code)
        ? (body.code as ErrorCode)
        : 'payment_failed';
    } catch {
      return 'payment_failed';
    }
  }
  return 'network';
}

export type RazorpayOrder = { orderId: string; amountPaise: number; keyId: string };

export async function createRazorpayOrder(
  target: { bookingId: string } | { membershipId: string },
): Promise<RazorpayOrder | ErrorCode> {
  const { data, error } = await supabase.functions.invoke<RazorpayOrder>('payments-create-order', {
    body: target,
  });
  if (error || !data) return errorFromFunction(error);
  return data;
}
