import { en, type Messages } from './en';
import { hi } from './hi';

export type { Messages } from './en';

/** Hindi first: it is the default for first-time users (README §11.6). */
export const LOCALES = ['hi', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'hi';
export const LOCALE_COOKIE = 'locale';

/** BCP 47 tags for <html lang>, Intl formatting and the manifest. */
export const LOCALE_TAGS: Record<Locale, string> = { hi: 'hi-IN', en: 'en-IN' };

const MESSAGES: Record<Locale, Messages> = { hi, en };

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

export function getMessages(locale: Locale): Messages {
  return MESSAGES[locale];
}

export function otherLocale(locale: Locale): Locale {
  return locale === 'hi' ? 'en' : 'hi';
}

/** Replaces `{name}` placeholders; unknown placeholders are left as-is. */
export function formatMessage(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in params ? String(params[key]) : match,
  );
}
