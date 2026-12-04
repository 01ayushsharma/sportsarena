'use client';

import { ERROR_CODES, type ErrorCode } from '@arena/shared';
import { createClient } from '@/lib/supabase/client';

type RazorpayOptions = {
  key: string;
  order_id: string;
  amount: number;
  currency: 'INR';
  name: string;
  prefill?: { contact?: string; name?: string };
  theme?: { color: string };
  handler: () => void;
  modal?: { ondismiss?: () => void };
};
declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => { open: () => void };
  }
}

const CHECKOUT_SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js';

function loadRazorpay(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = CHECKOUT_SCRIPT;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

/** Edge Function errors carry `{ code }` in the JSON body; anything else is a network problem. */
async function errorFromFunction(error: unknown): Promise<ErrorCode> {
  const context = (error as { context?: unknown } | null)?.context;
  if (context instanceof Response) {
    try {
      const body = (await context.json()) as { code?: unknown };
      const code = body.code;
      return typeof code === 'string' && (ERROR_CODES as readonly string[]).includes(code)
        ? (code as ErrorCode)
        : 'payment_failed';
    } catch {
      return 'payment_failed';
    }
  }
  return 'network';
}

/**
 * Creates (or reuses) the server-side Razorpay order and opens Checkout. `onPaid` only means the
 * customer finished in the popup; the webhook is what confirms (README §7.6).
 */
export async function payWithRazorpay(
  target:
    | { bookingId: string }
    | { membershipId: string }
    | { feeInvoiceId: string; amountPaise: number },
  prefill: { phone: string | null; name: string | null },
  onPaid: () => void,
): Promise<ErrorCode | null> {
  const supabase = createClient();
  const { data, error } = await supabase.functions.invoke<{
    orderId: string;
    amountPaise: number;
    keyId: string;
  }>('payments-create-order', { body: target });
  if (error || !data) return errorFromFunction(error);
  if (!(await loadRazorpay()) || !window.Razorpay) return 'network';
  new window.Razorpay({
    key: data.keyId,
    order_id: data.orderId,
    amount: data.amountPaise,
    currency: 'INR',
    name: 'Sports Arena',
    prefill: { contact: prefill.phone ?? undefined, name: prefill.name ?? undefined },
    theme: { color: '#0B1F3A' },
    handler: onPaid,
  }).open();
  return null;
}
