// Dependency-free so the notifications-dispatch Edge Function (Deno) can import it directly.

export const NOTIFICATION_TEMPLATES = [
  'booking_confirmed',
  'booking_reminder',
  'booking_cancelled',
  'no_show_recorded',
  'membership_purchased',
  'membership_expiring',
  'membership_frozen',
  'referral_reward',
  'academy_checked_in',
  'academy_absent',
  'academy_pickup',
  'academy_pickup_code',
  'academy_fee_due',
  'academy_incident',
] as const;
export type NotificationTemplate = (typeof NOTIFICATION_TEMPLATES)[number];

type MembershipTemplate = Extract<NotificationTemplate, `membership_${string}`>;
type AcademyTemplate = Extract<NotificationTemplate, `academy_${string}`>;
type BookingTemplate = Exclude<
  NotificationTemplate,
  MembershipTemplate | AcademyTemplate | 'referral_reward'
>;

/** `payload` written by `private.queue_referral_notification`. */
export type ReferralNotificationPayload = { customer_name: string | null; amount_paise: number };

/** `payload` written by `private.queue_booking_notification`. */
export type BookingNotificationPayload = {
  customer_name: string | null;
  court_en: string;
  court_hi: string;
  starts_at: string;
  ends_at: string;
  time_zone: string;
  code: string | null;
  amount_paise: number;
};

type OutboxBase = { id: string; phone: string; locale: 'hi' | 'en' };

export type OutboxNotification =
  | (OutboxBase & { template: BookingTemplate; payload: BookingNotificationPayload })
  | (OutboxBase & { template: MembershipTemplate; payload: MembershipNotificationPayload })
  | (OutboxBase & { template: 'referral_reward'; payload: ReferralNotificationPayload })
  | (OutboxBase & { template: AcademyTemplate; payload: AcademyNotificationPayload });

/** `payload` written by `private.queue_child_notification` (sent to the parent). */
export type AcademyNotificationPayload = {
  child_name: string;
  batch_en: string;
  batch_hi: string;
  at: string;
  time_zone: string;
  guardian_name?: string;
  /** One-time pickup code for `academy_pickup_code`. */
  code?: string;
  amount_paise?: number;
  due_date?: string;
};

/** `payload` written by `private.queue_membership_notification`. */
export type MembershipNotificationPayload = {
  customer_name: string | null;
  plan_en: string;
  plan_hi: string;
  start_date: string | null;
  end_date: string | null;
  days_left: number | null;
  /** Only for `membership_frozen` (then `start_date` is the first paused day). */
  freeze_until?: string | null;
};

function calendarDate(date: string | null, tag: string): string {
  if (!date) return '-';
  return new Intl.DateTimeFormat(tag, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${date}T12:00:00Z`));
}

function isMembershipNotification(
  n: OutboxNotification,
): n is Extract<OutboxNotification, { template: MembershipTemplate }> {
  return n.template.startsWith('membership_');
}

function isAcademyNotification(
  n: OutboxNotification,
): n is Extract<OutboxNotification, { template: AcademyTemplate }> {
  return n.template.startsWith('academy_');
}

function isReferralNotification(
  n: OutboxNotification,
): n is Extract<OutboxNotification, { template: 'referral_reward' }> {
  return n.template === 'referral_reward';
}

function rupees(paise: number, tag: string): string {
  return new Intl.NumberFormat(tag, {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
  }).format(paise / 100);
}

function academyParameters(
  n: Extract<OutboxNotification, { template: AcademyTemplate }>,
  tag: string,
): string[] {
  const p = n.payload;
  const at = new Date(p.at);
  const time = new Intl.DateTimeFormat(tag, {
    timeZone: p.time_zone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
  const date = new Intl.DateTimeFormat(tag, {
    timeZone: p.time_zone,
    day: 'numeric',
    month: 'short',
  }).format(at);
  const batch = n.locale === 'hi' ? p.batch_hi : p.batch_en;
  switch (n.template) {
    case 'academy_checked_in':
      return [p.child_name, batch, time];
    case 'academy_absent':
      return [p.child_name, batch, date];
    case 'academy_pickup':
      return [p.child_name, p.guardian_name ?? '-', time];
    case 'academy_pickup_code':
      return [p.child_name, p.guardian_name ?? '-', p.code ?? '-'];
    case 'academy_fee_due':
      return [
        p.child_name,
        batch,
        rupees(p.amount_paise ?? 0, tag),
        calendarDate(p.due_date ?? null, tag),
      ];
    case 'academy_incident':
      return [p.child_name, date];
  }
}

/** Body parameters, in order, for each approved template (see docs/notification-templates.md). */
export function templateParameters(n: OutboxNotification): string[] {
  const tag = n.locale === 'hi' ? 'hi-IN' : 'en-IN';
  const fallbackName = n.locale === 'hi' ? 'ग्राहक' : 'Customer';
  if (isAcademyNotification(n)) return academyParameters(n, tag);
  if (isReferralNotification(n)) {
    return [n.payload.customer_name?.trim() || fallbackName, rupees(n.payload.amount_paise, tag)];
  }
  if (isMembershipNotification(n)) {
    const p = n.payload;
    const name = p.customer_name?.trim() || fallbackName;
    const plan = n.locale === 'hi' ? p.plan_hi : p.plan_en;
    switch (n.template) {
      case 'membership_purchased':
        return [name, plan, calendarDate(p.start_date, tag), calendarDate(p.end_date, tag)];
      case 'membership_expiring':
        return [name, plan, String(p.days_left ?? ''), calendarDate(p.end_date, tag)];
      case 'membership_frozen':
        return [
          name,
          plan,
          calendarDate(p.start_date, tag),
          calendarDate(p.freeze_until ?? null, tag),
          calendarDate(p.end_date, tag),
        ];
    }
  }
  return bookingParameters(n.template, n.payload, n.locale, tag, fallbackName);
}

function bookingParameters(
  template: BookingTemplate,
  p: BookingNotificationPayload,
  locale: 'hi' | 'en',
  tag: string,
  fallbackName: string,
): string[] {
  const start = new Date(p.starts_at);
  const date = new Intl.DateTimeFormat(tag, {
    timeZone: p.time_zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(start);
  const time = (d: Date) =>
    new Intl.DateTimeFormat(tag, {
      timeZone: p.time_zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(d);
  const slot = `${time(start)}–${time(new Date(p.ends_at))}`;
  const name = p.customer_name?.trim() || fallbackName;
  const court = locale === 'hi' ? p.court_hi : p.court_en;
  const code = p.code ?? '-';

  switch (template) {
    case 'booking_confirmed':
      return [name, court, date, slot, code];
    case 'booking_reminder':
      return [name, court, slot, code];
    case 'booking_cancelled':
    case 'no_show_recorded':
      return [name, court, date, slot];
  }
}

/**
 * Push text per template, identical to the WhatsApp bodies in docs/notification-templates.md
 * (a test keeps the two in sync). `{{n}}` are the template parameters.
 */
export const PUSH_TEXT: Record<NotificationTemplate, { en: string; hi: string }> = {
  booking_confirmed: {
    en: 'Hi {{1}}, your booking at Sports Arena is confirmed: {{2}}, {{3}}, {{4}}. Show your QR or code {{5}} at the desk.',
    hi: 'नमस्ते {{1}}, Sports Arena में आपकी बुकिंग पक्की है: {{2}}, {{3}}, {{4}}। डेस्क पर अपना QR या कोड {{5}} दिखाएँ।',
  },
  booking_reminder: {
    en: 'Reminder: {{1}}, you play today at {{3}} on {{2}}. Check-in code {{4}}. See you soon!',
    hi: 'याद दिलाना: {{1}}, आज {{3}} बजे {{2}} पर आपका खेल है। चेक-इन कोड {{4}}। जल्द मिलते हैं!',
  },
  booking_cancelled: {
    en: 'Hi {{1}}, your booking for {{2}} on {{3}}, {{4}} has been cancelled. Any refund is in your Sports Arena wallet.',
    hi: 'नमस्ते {{1}}, {{3}}, {{4}} को {{2}} की आपकी बुकिंग रद्द हो गई है। कोई भी रिफ़ंड आपके Sports Arena वॉलेट में है।',
  },
  no_show_recorded: {
    en: 'Hi {{1}}, we missed you for {{2}} on {{3}}, {{4}}. The booking was marked as a no-show.',
    hi: 'नमस्ते {{1}}, {{3}}, {{4}} को {{2}} पर आप नहीं आए। बुकिंग को नो-शो मार्क किया गया है।',
  },
  membership_purchased: {
    en: 'Welcome {{1}}! Your Sports Arena {{2}} membership is active from {{3}} to {{4}}.',
    hi: 'स्वागत है {{1}}! आपकी Sports Arena {{2}} सदस्यता {{3}} से {{4}} तक चालू है।',
  },
  membership_expiring: {
    en: 'Hi {{1}}, your {{2}} membership ends in {{3}} day(s) on {{4}}. Renew in the app to keep member prices.',
    hi: 'नमस्ते {{1}}, आपकी {{2}} सदस्यता {{3}} दिन में, {{4}} को खत्म हो रही है। सदस्य कीमतें बनाए रखने के लिए ऐप में रिन्यू करें।',
  },
  membership_frozen: {
    en: 'Hi {{1}}, your {{2}} membership is paused from {{3}} to {{4}}. It now ends on {{5}}.',
    hi: 'नमस्ते {{1}}, आपकी {{2}} सदस्यता {{3}} से {{4}} तक रुकी है। अब यह {{5}} को खत्म होगी।',
  },
  referral_reward: {
    en: 'Hi {{1}}, {{2}} referral credit has been added to your Sports Arena wallet. Thanks for inviting a friend!',
    hi: 'नमस्ते {{1}}, आपके Sports Arena वॉलेट में {{2}} रेफ़रल क्रेडिट जोड़ा गया। दोस्त को बुलाने के लिए धन्यवाद!',
  },
  academy_checked_in: {
    en: '{{1}} has checked in for {{2}} at {{3}}.',
    hi: '{{1}} का {{2}} में {{3}} बजे चेक-इन हुआ।',
  },
  academy_absent: {
    en: '{{1}} was marked absent from {{2}} on {{3}}. Please call us if this is unexpected.',
    hi: '{{1}} {{3}} को {{2}} में गैरहाज़िर रहे। अगर यह अप्रत्याशित है तो हमें फ़ोन करें।',
  },
  academy_pickup: {
    en: '{{1}} was picked up by {{2}} at {{3}}.',
    hi: '{{1}} को {{2}} {{3}} बजे ले गए।',
  },
  academy_pickup_code: {
    en: '{{2}} wants to collect {{1}} from the academy. If you agree, give them this code: {{3}}. If not, call us now.',
    hi: '{{2}} एकेडमी से {{1}} को लेना चाहते हैं। अगर आप सहमत हैं तो उन्हें यह कोड दें: {{3}}। अगर नहीं, तो अभी हमें फ़ोन करें।',
  },
  academy_fee_due: {
    en: 'Academy fee for {{1}} ({{2}}): {{3}} due by {{4}}. Pay in the app or at the desk.',
    hi: '{{1}} ({{2}}) की एकेडमी फ़ीस: {{3}}, {{4}} तक देय। ऐप में या डेस्क पर भुगतान करें।',
  },
  academy_incident: {
    en: 'Please call Sports Arena about {{1}} ({{2}}). Our staff will explain what happened.',
    hi: 'कृपया {{1}} के बारे में Sports Arena को फ़ोन करें ({{2}})। हमारा स्टाफ़ बताएगा क्या हुआ।',
  },
};

/** Expo push messages for one outbox notification, one per device token. */
export function expoPushMessages(n: OutboxNotification, tokens: readonly string[]) {
  const params = templateParameters(n);
  const body = PUSH_TEXT[n.template][n.locale].replace(
    /\{\{(\d+)\}\}/g,
    (_, i: string) => params[Number(i) - 1] ?? '',
  );
  return tokens.map((to) => ({
    to,
    title: 'Sports Arena',
    body,
    sound: 'default' as const,
    data: { template: n.template },
  }));
}

/** WhatsApp Cloud API `messages` request body for an approved template. */
export function whatsAppTemplateMessage(n: OutboxNotification) {
  return {
    messaging_product: 'whatsapp',
    to: n.phone.replace(/^\+/, ''),
    type: 'template',
    template: {
      name: n.template,
      language: { code: n.locale },
      components: [
        {
          type: 'body',
          parameters: templateParameters(n).map((text) => ({ type: 'text', text })),
        },
      ],
    },
  };
}
