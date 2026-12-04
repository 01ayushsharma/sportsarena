import { getMessages, isLocale, type Locale, type Messages } from '@arena/shared';
import { notFound } from 'next/navigation';
import { locale as localeParam } from 'next/root-params';

/** Current locale and messages for Server Components under app/[locale]. */
export async function getI18n(): Promise<{ locale: Locale; messages: Messages }> {
  const locale = await localeParam();
  if (!isLocale(locale)) notFound();
  return { locale, messages: getMessages(locale) };
}
