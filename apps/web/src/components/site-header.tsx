import type { Locale, Messages } from '@arena/shared';
import Link from 'next/link';
import { LocaleToggle } from '@/components/locale-toggle';
import { Logo } from '@/components/logo';
import { localizedPath } from '@/lib/routes';

const LINKS = [
  ['book', '/book'],
  ['bookings', '/bookings'],
  ['membership', '/membership'],
  ['wallet', '/wallet'],
  ['academy', '/academy'],
  ['account', '/account'],
] as const;

/** Navy top bar for customer pages. Static: never reads the session. */
export function SiteHeader({ locale, messages }: { locale: Locale; messages: Messages }) {
  return (
    <header className="bg-primary text-primary-foreground">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
        <Link href={localizedPath(locale, '/')} aria-label={messages.common.homeLink}>
          <Logo tone="light" />
        </Link>
        <LocaleToggle locale={locale} className="text-primary-foreground" />
      </div>
      <nav aria-label={messages.nav.book} className="mx-auto max-w-5xl overflow-x-auto px-2 pb-2">
        <ul className="flex gap-1 whitespace-nowrap">
          {LINKS.map(([key, path]) => (
            <li key={key}>
              <Link
                href={localizedPath(locale, path)}
                className="block rounded-md px-3 py-2 text-sm font-medium hover:bg-primary-foreground/10"
              >
                {messages.nav[key]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
