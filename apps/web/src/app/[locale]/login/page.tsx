import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { LocaleToggle } from '@/components/locale-toggle';
import { Logo } from '@/components/logo';
import { getI18n } from '@/lib/i18n';
import { localizedPath } from '@/lib/routes';
import { LoginFlow } from './login-flow';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.login.metaTitle };
}

export default async function LoginPage() {
  const { locale, messages } = await getI18n();

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-8 px-6 py-12">
      <div className="flex items-center justify-between gap-2">
        <Link href={localizedPath(locale, '/')} aria-label={messages.common.homeLink}>
          <Logo />
        </Link>
        <LocaleToggle locale={locale} className="text-primary" />
      </div>
      <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}>
        <LoginFlow locale={locale} t={messages.login} errors={messages.errors} />
      </Suspense>
    </main>
  );
}
