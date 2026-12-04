// Razorpay webhook: the ONLY path that marks an online payment as paid (README §7.6).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { reportError } from '../../../packages/shared/src/error-reporting.ts';
import {
  parseRazorpayWebhook,
  verifyRazorpayWebhook,
} from '../../../packages/shared/src/razorpay.ts';

function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`missing env ${name}`);
  return value;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });

  const rawBody = await req.text();
  const valid = await verifyRazorpayWebhook(
    rawBody,
    req.headers.get('X-Razorpay-Signature'),
    env('RAZORPAY_WEBHOOK_SECRET'),
  );
  if (!valid) return new Response('invalid signature', { status: 401 });

  let payment;
  try {
    payment = parseRazorpayWebhook(JSON.parse(rawBody));
  } catch {
    return new Response('bad json', { status: 400 });
  }
  // Events we do not act on are acknowledged so Razorpay stops retrying them.
  if (!payment) return new Response('ignored', { status: 200 });

  const service = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false },
  });
  const { data, error } = await service.rpc('confirm_razorpay_payment', {
    _order_id: payment.orderId,
    _payment_id: payment.paymentId,
    _amount_paise: payment.amountPaise,
  });

  if (error) {
    if (error.code === 'P0001' && error.message === 'payment_mismatch') {
      // Retrying cannot fix a mismatch; acknowledge and leave it for manual reconciliation.
      console.error('razorpay payment mismatch', payment);
      await reportError(Deno.env.get('SENTRY_DSN'), new Error('razorpay payment mismatch'), {
        platform: 'edge',
        tags: { fn: 'razorpay-webhook', order: payment.orderId },
      });
      return new Response('mismatch', { status: 200 });
    }
    console.error('confirm_razorpay_payment failed', error);
    await reportError(Deno.env.get('SENTRY_DSN'), new Error(error.message), {
      platform: 'edge',
      tags: { fn: 'razorpay-webhook', code: error.code ?? '' },
    });
    return new Response('retry', { status: 500 });
  }
  return new Response(String(data), { status: 200 });
});
