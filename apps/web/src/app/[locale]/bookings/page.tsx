import {
  formatMessage,
  formatPaise,
  isFreeCancellation,
  parseTstzRange,
  type Locale,
} from '@arena/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { SiteHeader } from '@/components/site-header';
import { Button } from '@/components/ui/button';
import { getCurrentProfile } from '@/lib/auth';
import { getSettingInt, getWalletBalance, listMyBookings } from '@/lib/booking';
import { getVenue, listCourts } from '@/lib/catalogue';
import { formatDate, formatTime } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { localizedPath, loginPathFor } from '@/lib/routes';
import { cn } from '@/lib/utils';
import { CancelBookingButton } from './cancel-button';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.bookings.metaTitle };
}

export default async function BookingsPage() {
  const { locale, messages } = await getI18n();
  return (
    <div className="flex flex-1 flex-col">
      <SiteHeader locale={locale} messages={messages} />
      <main className="mx-auto grid w-full max-w-2xl gap-4 px-4 py-6">
        <h1 className="text-2xl">{messages.bookings.title}</h1>
        <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}>
          <BookingList locale={locale} />
        </Suspense>
      </main>
    </div>
  );
}

const STATUS_TONE: Record<string, string> = {
  confirmed: 'bg-cta text-cta-foreground',
  checked_in: 'bg-primary text-primary-foreground',
  held: 'bg-muted text-foreground',
};

async function BookingList({ locale }: { locale: Locale }) {
  const { messages } = await getI18n();
  const t = messages.bookings;
  const profile = await getCurrentProfile();
  if (!profile) redirect(loginPathFor(locale, localizedPath(locale, '/bookings')));

  const [bookings, venue, courts, wallet, freeBeforeHours] = await Promise.all([
    listMyBookings(profile.id),
    getVenue(),
    listCourts(),
    getWalletBalance(),
    getSettingInt('cancellation.free_before_hours'),
  ]);
  const now = new Date();
  const tz = venue.timezone;
  const rows = bookings.flatMap((b) => {
    const range = parseTstzRange(b.time_range);
    if (!range) return [];
    const court = courts.find((c) => c.id === b.resource_id);
    return [
      { ...b, range, courtName: court ? (locale === 'hi' ? court.name_hi : court.name_en) : '' },
    ];
  });
  const upcoming = rows.filter((b) => b.range.end > now).reverse();
  const past = rows.filter((b) => b.range.end <= now);

  const renderRow = (b: (typeof rows)[number]) => {
    const canCancel = b.status === 'confirmed' && b.range.start > now;
    const free = isFreeCancellation(b.range.start, now, freeBeforeHours);
    return (
      <li key={b.id} className="grid gap-2 rounded-lg border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">
            {b.courtName} · {formatDate(b.range.start, locale, tz)}
          </p>
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-xs font-semibold',
              STATUS_TONE[b.status] ?? 'bg-muted text-muted-foreground',
            )}
          >
            {t.status[b.status]}
          </span>
        </div>
        <p className="text-sm text-muted-foreground tabular-nums">
          {formatTime(b.range.start, locale, tz)}–{formatTime(b.range.end, locale, tz)} ·{' '}
          {formatPaise(b.final_paise, locale)}
        </p>
        {b.qr_secret && ['confirmed', 'checked_in'].includes(b.status) && (
          <p className="text-sm">
            {messages.checkout.checkinCode}:{' '}
            <span className="font-heading text-lg font-bold tracking-widest">{b.qr_secret}</span>
          </p>
        )}
        {b.status === 'confirmed' && (
          <Button asChild size="sm" variant="primary" className="justify-self-start">
            <Link href={localizedPath(locale, `/checkout/${b.id}`)}>{t.showQr}</Link>
          </Button>
        )}
        {b.status === 'held' && (
          <Button asChild size="sm" className="justify-self-start">
            <Link href={localizedPath(locale, `/checkout/${b.id}`)}>{t.resume}</Link>
          </Button>
        )}
        {canCancel && (
          <CancelBookingButton
            bookingId={b.id}
            confirmText={
              free
                ? formatMessage(t.cancelConfirmFree, { amount: formatPaise(b.final_paise, locale) })
                : formatMessage(t.cancelConfirmLate, { hours: freeBeforeHours })
            }
            labels={{
              cancel: t.cancel,
              cancelling: t.cancelling,
              cancelled: t.cancelled,
              refunded: t.refunded,
            }}
            locale={locale}
            errors={messages.errors}
          />
        )}
      </li>
    );
  };

  return (
    <div className="grid gap-6">
      <p className="text-sm text-muted-foreground">
        {formatMessage(t.wallet, { amount: formatPaise(wallet, locale) })}
      </p>
      {rows.length === 0 && (
        <div className="grid gap-3">
          <p className="text-muted-foreground">{t.none}</p>
          <Button asChild className="justify-self-start">
            <Link href={localizedPath(locale, '/book')}>{messages.home.ctaBook}</Link>
          </Button>
        </div>
      )}
      {upcoming.length > 0 && (
        <section className="grid gap-3">
          <h2 className="text-lg">{t.upcoming}</h2>
          <ul className="grid gap-3">{upcoming.map(renderRow)}</ul>
        </section>
      )}
      {past.length > 0 && (
        <section className="grid gap-3">
          <h2 className="text-lg">{t.past}</h2>
          <ul className="grid gap-3">{past.map(renderRow)}</ul>
        </section>
      )}
    </div>
  );
}
