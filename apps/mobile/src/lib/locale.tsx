import 'expo-sqlite/localStorage/install';
import {
  DEFAULT_LOCALE,
  getMessages,
  isLocale,
  LOCALE_COOKIE,
  type Locale,
  type Messages,
} from '@arena/shared';
import { createContext, use, useCallback, useMemo, useState, type ReactNode } from 'react';

type LocaleState = {
  locale: Locale;
  messages: Messages;
  setLocale: (locale: Locale) => void;
};

const LocaleContext = createContext<LocaleState | null>(null);

// First launch has nothing stored, so users start in Hindi (README §11.6).
function readStoredLocale(): Locale {
  const stored = localStorage.getItem(LOCALE_COOKIE);
  return isLocale(stored) ? stored : DEFAULT_LOCALE;
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(readStoredLocale);

  const setLocale = useCallback((next: Locale) => {
    localStorage.setItem(LOCALE_COOKIE, next);
    setLocaleState(next);
  }, []);

  const value = useMemo(
    () => ({ locale, messages: getMessages(locale), setLocale }),
    [locale, setLocale],
  );

  return <LocaleContext value={value}>{children}</LocaleContext>;
}

export function useI18n(): LocaleState {
  const value = use(LocaleContext);
  if (!value) throw new Error('useI18n must be used within a LocaleProvider');
  return value;
}
