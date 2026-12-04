import { describe, expect, it } from 'vitest';
import { parseRazorpayWebhook, razorpayCheckoutHtml, verifyRazorpayWebhook } from './razorpay';

const SECRET = 'whsec_test';

async function sign(body: string, secret = SECRET) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('');
}

const captured = {
  event: 'payment.captured',
  payload: {
    payment: { entity: { id: 'pay_1', order_id: 'order_1', amount: 27000, status: 'captured' } },
  },
};

describe('verifyRazorpayWebhook', () => {
  const body = JSON.stringify(captured);

  it('matches the RFC 4231-style known HMAC-SHA256 vector', async () => {
    const known = 'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8';
    expect(
      await verifyRazorpayWebhook('The quick brown fox jumps over the lazy dog', known, 'key'),
    ).toBe(true);
  });

  it('accepts the correct signature', async () => {
    expect(await verifyRazorpayWebhook(body, await sign(body), SECRET)).toBe(true);
  });

  it('rejects tampered bodies, wrong secrets and missing headers', async () => {
    const good = await sign(body);
    expect(await verifyRazorpayWebhook(body.replace('27000', '1'), good, SECRET)).toBe(false);
    expect(await verifyRazorpayWebhook(body, good, 'other')).toBe(false);
    expect(await verifyRazorpayWebhook(body, null, SECRET)).toBe(false);
    expect(await verifyRazorpayWebhook(body, good.slice(0, 10), SECRET)).toBe(false);
    expect(await verifyRazorpayWebhook(body, good, '')).toBe(false);
  });
});

describe('razorpayCheckoutHtml', () => {
  it('embeds the order and cannot be broken out of by prefill text', () => {
    const html = razorpayCheckoutHtml({
      keyId: 'rzp_test_1',
      orderId: 'order_9',
      amountPaise: 30000,
      prefill: { name: '</script><script>alert(1)</script>' },
    });
    expect(html).toContain('"order_id":"order_9"');
    expect(html).toContain('"amount":30000');
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    expect(html).not.toContain('<script>alert');
  });
});

describe('parseRazorpayWebhook', () => {
  it('extracts captured payments', () => {
    expect(parseRazorpayWebhook(captured)).toEqual({
      orderId: 'order_1',
      paymentId: 'pay_1',
      amountPaise: 27000,
    });
    expect(parseRazorpayWebhook({ ...captured, event: 'order.paid' })?.orderId).toBe('order_1');
  });

  it('ignores other events and malformed payloads', () => {
    expect(parseRazorpayWebhook({ ...captured, event: 'payment.failed' })).toBeNull();
    expect(parseRazorpayWebhook({ event: 'payment.captured', payload: {} })).toBeNull();
    expect(
      parseRazorpayWebhook({
        event: 'payment.captured',
        payload: {
          payment: { entity: { id: 'p', order_id: 'o', amount: 1.5, status: 'captured' } },
        },
      }),
    ).toBeNull();
    expect(parseRazorpayWebhook(null)).toBeNull();
  });
});
