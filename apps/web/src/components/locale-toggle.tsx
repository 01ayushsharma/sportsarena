import { getMessages, otherLocale, type Locale } from '@arena/shared';
import { Suspense } from 'react';
import { LanguageLink, LanguageSwitcher } from './language-switcher';

/** Server wrapper that passes only the two strings the switcher needs to the client. */
export function LocaleToggle({ locale, className }: { locale: Locale; className?: string }) {
  const target = otherLocale(locale);
  const props = {
    targetLocale: target,
    targetName: getMessages(target).common.languageName,
    label: getMessages(locale).common.languageSwitchLabel,
    className,
  };
  // On dynamic routes (e.g. /checkout/[id]) the pathname is runtime data, so it streams in.
  return (
    <Suspense fallback={<LanguageLink {...props} path="/" />}>
      <LanguageSwitcher {...props} />
    </Suspense>
  );
}
