// Dependency-free (Web Crypto only) so the Supabase Edge Functions (Deno) can import this file directly.

const encoder = new TextEncoder();

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
  return Array.from(signature, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Length-independent comparison so timing does not reveal how much of a signature matched. */
function timingSafeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

/** Verifies the `X-Razorpay-Signature` header against the raw webhook body. */
export async function verifyRazorpayWebhook(
  rawBody: string,
  signature: string | null,
  webhookSecret: string,
): Promise<boolean> {
  if (!signature || !webhookSecret) return false;
  return timingSafeEqual(
    await hmacSha256Hex(webhookSecret, rawBody),
    signature.trim().toLowerCase(),
  );
}

export type RazorpayWebhookPayment = {
  orderId: string;
  paymentId: string;
  amountPaise: number;
};

/**
 * Extracts the captured payment from a `payment.captured` or `order.paid` event.
 * Other events (and malformed bodies) return null and are acknowledged without action.
 */
export function parseRazorpayWebhook(body: unknown): RazorpayWebhookPayment | null {
  if (typeof body !== 'object' || body === null) return null;
  const { event, payload } = body as { event?: unknown; payload?: unknown };
  if (event !== 'payment.captured' && event !== 'order.paid') return null;
  const entity = (payload as { payment?: { entity?: Record<string, unknown> } } | undefined)
    ?.payment?.entity;
  if (!entity) return null;
  const { order_id: orderId, id: paymentId, amount, status } = entity;
  if (
    typeof orderId !== 'string' ||
    typeof paymentId !== 'string' ||
    typeof amount !== 'number' ||
    !Number.isSafeInteger(amount) ||
    status !== 'captured'
  ) {
    return null;
  }
  return { orderId, paymentId, amountPaise: amount };
}

export type CheckoutPageInput = {
  keyId: string;
  orderId: string;
  amountPaise: number;
  prefill: { contact?: string; name?: string };
};

/**
 * Self-contained page that opens Razorpay Checkout inside a mobile WebView. It posts `paid` or
 * `dismissed` to the app; only the webhook confirms the payment (README §7.6).
 */
export function razorpayCheckoutHtml(input: CheckoutPageInput): string {
  const options = {
    key: input.keyId,
    order_id: input.orderId,
    amount: input.amountPaise,
    currency: 'INR',
    name: 'Sports Arena',
    prefill: input.prefill,
    theme: { color: '#0B1F3A' },
  };
  // `<` escaped so customer-supplied text (name) can never close the script tag.
  const json = JSON.stringify(options).replace(/</g, '\\u003c');
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<script src="https://checkout.razorpay.com/v1/checkout.js"></script></head><body>
<script>
var send = function (m) { window.ReactNativeWebView && window.ReactNativeWebView.postMessage(m); };
var options = ${json};
options.handler = function () { send('paid'); };
options.modal = { ondismiss: function () { send('dismissed'); } };
if (window.Razorpay) { new window.Razorpay(options).open(); } else { send('failed'); }
</script></body></html>`;
}
