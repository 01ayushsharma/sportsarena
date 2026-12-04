/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  expoPushMessages,
  NOTIFICATION_TEMPLATES,
  PUSH_TEXT,
  templateParameters,
  whatsAppTemplateMessage,
  type OutboxNotification,
} from './notifications';

describe('push text', () => {
  it('matches the WhatsApp bodies documented for Meta approval', () => {
    const docs = readFileSync(
      new URL('../../../docs/notification-templates.md', import.meta.url),
      'utf8',
    );
    for (const template of NOTIFICATION_TEMPLATES) {
      expect(docs).toContain(`- en: \`${PUSH_TEXT[template].en}\``);
      expect(docs).toContain(`- hi: \`${PUSH_TEXT[template].hi}\``);
    }
  });

  it('fills the parameters for every device', () => {
    const messages = expoPushMessages(
      {
        id: 'n1',
        phone: '+919000000003',
        template: 'booking_confirmed',
        locale: 'en',
        payload: {
          customer_name: 'Asha',
          court_en: 'Court 1',
          court_hi: 'कोर्ट 1',
          starts_at: '2026-11-02T11:30:00Z',
          ends_at: '2026-11-02T12:30:00Z',
          time_zone: 'Asia/Kolkata',
          code: '482913',
          amount_paise: 30000,
        },
      },
      ['ExponentPushToken[a]', 'ExponentPushToken[b]'],
    );
    expect(messages).toHaveLength(2);
    expect(messages[0]!.body).toBe(
      'Hi Asha, your booking at Sports Arena is confirmed: Court 1, Mon, 2 Nov, 17:00–18:00. Show your QR or code 482913 at the desk.',
    );
  });
});

const base: OutboxNotification = {
  id: 'n1',
  phone: '+919000000003',
  template: 'booking_confirmed',
  locale: 'en',
  payload: {
    customer_name: 'Customer One',
    court_en: 'Court 1',
    court_hi: 'कोर्ट 1',
    starts_at: '2026-11-02T11:30:00Z',
    ends_at: '2026-11-02T12:30:00Z',
    time_zone: 'Asia/Kolkata',
    code: '482913',
    amount_paise: 30000,
  },
};

describe('templateParameters', () => {
  it('formats the slot in the venue timezone', () => {
    expect(templateParameters(base)).toEqual([
      'Customer One',
      'Court 1',
      'Mon, 2 Nov',
      '17:00–18:00',
      '482913',
    ]);
  });

  it('uses Hindi court names and a fallback name', () => {
    const params = templateParameters({
      ...base,
      locale: 'hi',
      template: 'booking_reminder',
      payload: { ...base.payload, customer_name: null },
    });
    expect(params).toEqual(['ग्राहक', 'कोर्ट 1', '17:00–18:00', '482913']);
  });

  it('omits the code for cancellations and no-shows', () => {
    expect(templateParameters({ ...base, template: 'booking_cancelled' })).toHaveLength(4);
    expect(templateParameters({ ...base, template: 'no_show_recorded' })).toHaveLength(4);
  });
});

describe('membership templates', () => {
  const membership = {
    id: 'n2',
    phone: '+919000000003',
    locale: 'en' as const,
    payload: {
      customer_name: 'Customer One',
      plan_en: 'Monthly',
      plan_hi: 'मासिक',
      start_date: '2026-11-01',
      end_date: '2026-11-30',
      days_left: 7,
    },
  };

  it('fills purchase and expiry reminders', () => {
    expect(templateParameters({ ...membership, template: 'membership_purchased' })).toEqual([
      'Customer One',
      'Monthly',
      '1 Nov 2026',
      '30 Nov 2026',
    ]);
    expect(
      templateParameters({ ...membership, template: 'membership_expiring', locale: 'hi' })[1],
    ).toBe('मासिक');
    expect(templateParameters({ ...membership, template: 'membership_expiring' })[2]).toBe('7');
  });

  it('fills the paused notice with pause dates and the new end date', () => {
    expect(
      templateParameters({
        ...membership,
        template: 'membership_frozen',
        payload: { ...membership.payload, start_date: '2026-11-10', freeze_until: '2026-11-14' },
      }),
    ).toEqual(['Customer One', 'Monthly', '10 Nov 2026', '14 Nov 2026', '30 Nov 2026']);
  });
});

describe('referral template', () => {
  it('names the customer and the credit', () => {
    expect(
      templateParameters({
        id: 'n9',
        phone: '+919000000003',
        locale: 'en',
        template: 'referral_reward',
        payload: { customer_name: null, amount_paise: 5000 },
      }),
    ).toEqual(['Customer', '₹50']);
  });
});

describe('academy templates', () => {
  const academy = {
    id: 'n3',
    phone: '+919000000003',
    locale: 'en' as const,
    payload: {
      child_name: 'Aarav',
      batch_en: 'Kids Beginners',
      batch_hi: 'बच्चों का बैच',
      at: '2026-11-02T11:35:00Z',
      time_zone: 'Asia/Kolkata',
      guardian_name: 'Sunita',
      amount_paise: 135000,
      due_date: '2026-11-07',
    },
  };

  it('fills check-in, pickup and fee reminders for the parent', () => {
    expect(templateParameters({ ...academy, template: 'academy_checked_in' })).toEqual([
      'Aarav',
      'Kids Beginners',
      '17:05',
    ]);
    expect(templateParameters({ ...academy, template: 'academy_pickup' })[1]).toBe('Sunita');
    expect(templateParameters({ ...academy, template: 'academy_fee_due' })).toEqual([
      'Aarav',
      'Kids Beginners',
      '₹1,350',
      '7 Nov 2026',
    ]);
    expect(templateParameters({ ...academy, template: 'academy_absent', locale: 'hi' })[1]).toBe(
      'बच्चों का बैच',
    );
  });
});

describe('whatsAppTemplateMessage', () => {
  it('builds a Cloud API template message', () => {
    const message = whatsAppTemplateMessage(base);
    expect(message).toMatchObject({
      messaging_product: 'whatsapp',
      to: '919000000003',
      type: 'template',
      template: { name: 'booking_confirmed', language: { code: 'en' } },
    });
    expect(message.template.components[0]!.parameters[0]).toEqual({
      type: 'text',
      text: 'Customer One',
    });
  });
});
