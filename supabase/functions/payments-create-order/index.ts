// Creates (or reuses) a Razorpay order for a held booking. Money amounts come from the database only.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { reportError } from '../../../packages/shared/src/error-reporting.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`missing env ${name}`);
  return value;
}

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((o) => o.trim());
  return {
    'Access-Control-Allow-Origin': origin && allowed.includes(origin) ? origin : 'null',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

/** P0001 messages are the stable error codes raised by `public.app_error`. */
function errorCode(error: { code?: string; message?: string }): string {
  return error.code === 'P0001' && error.message ? error.message : 'payment_failed';
}

async function createRazorpayOrder(paymentId: string, refId: string, amountPaise: number) {
  const auth = btoa(`${env('RAZORPAY_KEY_ID')}:${env('RAZORPAY_KEY_SECRET')}`);
  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: amountPaise,
      currency: 'INR',
      receipt: paymentId,
      notes: { payment_id: paymentId, ref_id: refId },
    }),
  });
  if (!response.ok) throw new Error(`razorpay orders ${response.status}`);
  const order = (await response.json()) as { id?: unknown; amount?: unknown };
  if (typeof order.id !== 'string' || order.amount !== amountPaise) {
    throw new Error('unexpected razorpay order');
  }
  return order.id;
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req.headers.get('Origin'));
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json({ code: 'invalid_input' }, 405, cors);

  const authorization = req.headers.get('Authorization');
  if (!authorization) return json({ code: 'forbidden' }, 401, cors);

  let bookingId: unknown;
  let membershipId: unknown;
  let feeInvoiceId: unknown;
  let amountPaise: unknown;
  try {
    ({ bookingId, membershipId, feeInvoiceId, amountPaise } = (await req.json()) as {
      bookingId?: unknown;
      membershipId?: unknown;
      feeInvoiceId?: unknown;
      amountPaise?: unknown;
    });
  } catch {
    return json({ code: 'invalid_input' }, 400, cors);
  }
  const targets = [bookingId, membershipId, feeInvoiceId].filter((v) => v !== undefined);
  const targetId = targets[0];
  if (targets.length !== 1 || typeof targetId !== 'string' || !UUID.test(targetId)) {
    return json({ code: 'invalid_input' }, 400, cors);
  }
  if (feeInvoiceId && (typeof amountPaise !== 'number' || !Number.isSafeInteger(amountPaise))) {
    return json({ code: 'invalid_amount' }, 400, cors);
  }

  const supabaseUrl = env('SUPABASE_URL');
  // Runs as the caller: the RPC checks ownership and that the booking/membership is still payable.
  const asUser = createClient(supabaseUrl, env('SUPABASE_ANON_KEY'), {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const prepared = bookingId
    ? await asUser.rpc('prepare_online_payment', { _booking_id: targetId })
    : membershipId
      ? await asUser.rpc('prepare_membership_payment', { _membership_id: targetId })
      : await asUser.rpc('prepare_fee_payment', { _invoice_id: targetId, _amount: amountPaise });
  if (prepared.error) return json({ code: errorCode(prepared.error) }, 400, cors);
  const payment = (
    prepared.data as {
      payment_id: string;
      amount_paise: number;
      razorpay_order_id: string | null;
    }[]
  )[0];
  if (!payment) return json({ code: 'payment_failed' }, 400, cors);

  let orderId = payment.razorpay_order_id;
  if (!orderId) {
    const service = createClient(supabaseUrl, env('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { persistSession: false },
    });
    try {
      const created = await createRazorpayOrder(payment.payment_id, targetId, payment.amount_paise);
      // First writer wins if two tabs raced; both then return the attached order.
      const attached = await service.rpc('attach_razorpay_order', {
        _payment_id: payment.payment_id,
        _order_id: created,
      });
      if (attached.error) throw attached.error;
      const stored = await service
        .from('payments')
        .select('razorpay_order_id')
        .eq('id', payment.payment_id)
        .single();
      if (stored.error || !stored.data.razorpay_order_id)
        throw stored.error ?? new Error('no order');
      orderId = stored.data.razorpay_order_id as string;
    } catch (error) {
      console.error('create-order failed', error);
      await reportError(Deno.env.get('SENTRY_DSN'), error, {
        platform: 'edge',
        tags: { fn: 'payments-create-order' },
      });
      return json({ code: 'payment_failed' }, 502, cors);
    }
  }

  return json(
    { orderId, amountPaise: payment.amount_paise, keyId: env('RAZORPAY_KEY_ID') },
    200,
    cors,
  );
});
