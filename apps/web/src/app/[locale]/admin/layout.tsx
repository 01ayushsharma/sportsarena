import Link from 'next/link';
import { Suspense, type ReactNode } from 'react';
import { LocaleToggle } from '@/components/locale-toggle';
import { Logo } from '@/components/logo';
import { isAdmin } from '@/lib/catalogue';
import { getI18n } from '@/lib/i18n';
import { localizedPath } from '@/lib/routes';

const SECTIONS = [
  'calendar',
  'reports',
  'customers',
  'sports',
  'courts',
  'hours',
  'pricing',
  'blocks',
  'plans',
  'coupons',
  'academy',
  'sessions',
  'settings',
  'audit',
] as const;

export default async function AdminLayout({ children }: LayoutProps<'/[locale]/admin'>) {
  const { locale, messages } = await getI18n();
  const t = messages.admin;

  return (
    <div className="flex flex-1 flex-col">
      <header className="bg-primary text-primary-foreground print:hidden">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <Link href={localizedPath(locale, '/admin')} aria-label={t.openPanel}>
            <Logo tone="light" />
          </Link>
          <LocaleToggle locale={locale} className="text-primary-foreground" />
        </div>
        <nav aria-label={t.title} className="mx-auto max-w-6xl overflow-x-auto px-2 pb-2">
          <ul className="flex gap-1 whitespace-nowrap">
            {SECTIONS.map((section) => (
              <li key={section}>
                <Link
                  href={localizedPath(locale, `/admin/${section}`)}
                  className="block rounded-md px-3 py-2 text-sm font-medium hover:bg-primary-foreground/10"
                >
                  {t.nav[section]}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}>
          <AdminGate forbidden={t.forbidden}>{children}</AdminGate>
        </Suspense>
      </main>
    </div>
  );
}

/** Reads the session, so it must stay inside the Suspense boundary above. */
async function AdminGate({ children, forbidden }: { children: ReactNode; forbidden: string }) {
  if (!(await isAdmin())) {
    return (
      <p role="alert" className="text-destructive-text">
        {forbidden}
      </p>
    );
  }
  return children;
}
