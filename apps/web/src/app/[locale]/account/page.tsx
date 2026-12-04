import { formatMessage, type Locale } from '@arena/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { LocaleToggle } from '@/components/locale-toggle';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getCurrentProfile } from '@/lib/auth';
import { getI18n } from '@/lib/i18n';
import { localizedPath, loginPathFor } from '@/lib/routes';
import { SignOutButton } from './sign-out-button';
import { DeleteAccount } from './delete-account';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.account.metaTitle };
}

export default async function AccountPage() {
  const { locale } = await getI18n();

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-6 py-12">
      <LocaleToggle locale={locale} className="self-end text-primary" />
      <Suspense fallback={<div className="h-48 animate-pulse rounded-xl bg-muted" />}>
        <AccountDetails locale={locale} />
      </Suspense>
    </main>
  );
}

async function AccountDetails({ locale }: { locale: Locale }) {
  const { messages } = await getI18n();
  const t = messages.account;
  const profile = await getCurrentProfile();
  if (!profile?.fullName) redirect(loginPathFor(locale, localizedPath(locale, '/account')));

  return (
    <Card>
      <CardHeader>
        <CardTitle>{formatMessage(t.greeting, { name: profile.fullName })}</CardTitle>
        <CardDescription>{profile.phone}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          {t.roles}:{' '}
          <span className="font-medium text-foreground">
            {profile.roles.map((role) => messages.roles[role]).join(', ')}
          </span>
        </p>
        <Button asChild>
          <Link href={localizedPath(locale, '/book')}>{messages.home.ctaBook}</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href={localizedPath(locale, '/bookings')}>{messages.nav.bookings}</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href={localizedPath(locale, '/wallet')}>{messages.nav.wallet}</Link>
        </Button>
        {profile.roles.some((role) => role === 'staff' || role === 'admin') && (
          <Button asChild variant="outline">
            <Link href={localizedPath(locale, '/staff')}>{messages.nav.staff}</Link>
          </Button>
        )}
        {profile.roles.includes('coach') && (
          <Button asChild variant="outline">
            <Link href={localizedPath(locale, '/coach')}>{messages.nav.coach}</Link>
          </Button>
        )}
        {profile.roles.includes('admin') && (
          <Button asChild variant="primary">
            <Link href={localizedPath(locale, '/admin')}>{t.adminLink}</Link>
          </Button>
        )}
        <SignOutButton
          loginPath={localizedPath(locale, '/login')}
          label={t.signOut}
          pendingLabel={t.signingOut}
        />
        <DeleteAccount
          homePath={localizedPath(locale, '/')}
          messages={{ account: t, errors: messages.errors }}
        />
      </CardContent>
    </Card>
  );
}
