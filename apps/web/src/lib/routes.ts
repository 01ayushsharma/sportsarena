import { DEFAULT_LOCALE, isLocale, type Locale } from '@arena/shared';

const PROTECTED_PREFIXES = [
  '/account',
  '/admin',
  '/bookings',
  '/checkout',
  '/staff',
  '/coach',
  '/wallet',
];

/** Splits `/hi/account` into `{ locale: 'hi', path: '/account' }`; locale is null when absent. */
export function splitLocale(pathname: string): { locale: Locale | null; path: string } {
  const [, first = '', ...rest] = pathname.split('/');
  if (!isLocale(first)) return { locale: null, path: pathname };
  return { locale: first, path: `/${rest.join('/')}` };
}

export function localizedPath(locale: Locale, path: string): string {
  return path === '/' || path === '' ? `/${locale}` : `/${locale}${path}`;
}

/** Locale for an un-prefixed URL: the last one the user chose, else Hindi. */
export function preferredLocale(cookieValue: string | undefined): Locale {
  return isLocale(cookieValue) ? cookieValue : DEFAULT_LOCALE;
}

/** `path` is locale-free, e.g. `/account`. */
export function isProtectedPath(path: string): boolean {
  return PROTECTED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** Same-origin, locale-prefixed path to return to after login (prevents open redirects). */
export function safeNextPath(raw: string | null | undefined, locale: Locale): string {
  const fallback = localizedPath(locale, '/account');
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return fallback;
  try {
    const url = new URL(raw, 'http://localhost');
    if (url.origin !== 'http://localhost') return fallback;
    const target = url.pathname + url.search;
    return splitLocale(url.pathname).locale ? target : localizedPath(locale, target);
  } catch {
    return fallback;
  }
}

export function loginPathFor(locale: Locale, next: string): string {
  const login = localizedPath(locale, '/login');
  return `${login}?next=${encodeURIComponent(safeNextPath(next, locale))}`;
}
