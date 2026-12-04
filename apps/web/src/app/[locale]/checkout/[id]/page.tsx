import { formatMessage, formatPaise, parseTstzRange, type Locale } from '@arena/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Suspense } from 'react';
import { SiteHeader } from '@/components/site-header';
import { CheckinQr } from '@/components/checkin-qr';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getCurrentProfile } from '@/lib/auth';
import { getBooking, getSettingInt, getWalletBalance, hasPaidPayment } from '@/lib/booking';
import { getVenue, listCourts } from '@/lib/catalogue';
import { formatDate, formatTime } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { localizedPath, loginPathFor } from '@/lib/routes';
import { CheckoutActions, CouponForm, HoldCountdown, ReleaseHoldButton } from './checkout-client';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.checkout.metaTitle };
}

export default async function CheckoutPage({ params }: PageProps<'/[locale]/checkout/[id]'>) {
  const { locale, messages } = await getI18n();
  return (
    <div className="flex flex-1 flex-col">
      <SiteHeader locale={locale} messages={messages} />
      <main className="mx-auto grid w-full max-w-md gap-4 px-4 py-6">
        <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
          <Checkout locale={locale} params={params} />
        </Suspense>
      </main>
    </div>
  );
}

async function Checkout({
  locale,
  params,
}: {
  locale: Locale;
  params: PageProps<'/[locale]/checkout/[id]'>['params'];
}) {
  const { id } = await params;
  const { messages } = await getI18n();
  const t = messages.checkout;
  const profile = await getCurrentProfile();
  if (!profile) redirect(loginPathFor(locale, localizedPath(locale, `/checkout/${id}`)));
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const booking = await getBooking(id);
  if (!booking || booking.user_id !== profile.id) notFound();
  const [venue, courts] = await Promise.all([getVenue(), listCourts()]);
  const range = parseTstzRange(booking.time_range);
  const court = courts.find((c) => c.id === booking.resource_id);
  const courtName = court ? (locale === 'hi' ? court.name_hi : court.name_en) : '';
  const tz = venue.timezone;
  const when = range
    ? `${formatDate(range.start, locale, tz)}, ${formatTime(range.start, locale, tz)}–${formatTime(range.end, locale, tz)}`
    : '';
  const bookAgain = (
    <Button asChild variant="primary">
      <Link href={localizedPath(locale, '/book')}>{t.backToBook}</Link>
    </Button>
  );

  if (['confirmed', 'checked_in', 'completed'].includes(booking.status)) {
    const [before, after] = await Promise.all([
      getSettingInt('checkin.before_minutes'),
      getSettingInt('checkin.after_minutes'),
    ]);
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t.confirmedTitle}</CardTitle>
          <CardDescription>
            {courtName} · {when}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {booking.status === 'confirmed' && range ? (
            <>
              <p className="text-sm text-muted-foreground">{t.confirmedBody}</p>
              <CheckinQr
                bookingId={booking.id}
                code={booking.qr_secret}
                startsAt={range.start}
                beforeMinutes={before}
                afterMinutes={after}
                timeZone={tz}
                locale={locale}
                messages={t}
              />
            </>
          ) : (
            <p className="font-medium">{messages.bookings.status[booking.status]}</p>
          )}
          <Button asChild variant="outline">
            <Link href={localizedPath(locale, '/bookings')}>{t.myBookings}</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const holdLive =
    booking.status === 'held' &&
    booking.hold_expires_at !== null &&
    new Date(booking.hold_expires_at) > new Date();

  if (!holdLive) {
    const refunded = await hasPaidPayment(booking.id);
    return (
      <Card>
        <CardHeader>
          <CardTitle>{refunded ? t.refundedTitle : t.holdExpired}</CardTitle>
          <CardDescription>
            {courtName} · {when}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <p className="text-sm text-muted-foreground">
            {refunded ? t.refundedBody : messages.errors.hold_expired}
          </p>
          {bookAgain}
        </CardContent>
      </Card>
    );
  }

  const [wallet, freeBeforeHours] = await Promise.all([
    getWalletBalance(),
    getSettingInt('cancellation.free_before_hours'),
  ]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.title}</CardTitle>
        <HoldCountdown
          expiresAt={booking.hold_expires_at!}
          template={t.holdFor}
          expiredLabel={t.holdExpired}
        />
      </CardHeader>
      <CardContent className="grid gap-5">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">{t.court}</dt>
          <dd>{courtName}</dd>
          <dt className="text-muted-foreground">{t.when}</dt>
          <dd>
            {when}
            {booking.seats > 1 && ` · ${formatMessage(t.seats, { count: booking.seats })}`}
          </dd>
          <dt className="text-muted-foreground">{t.price}</dt>
          <dd className="tabular-nums">
            {formatPaise(booking.price_paise, locale)}
            {booking.list_price_paise !== null &&
              booking.list_price_paise > booking.price_paise && (
                <span className="block text-xs text-muted-foreground">
                  {formatMessage(t.memberPrice, {
                    amount: formatPaise(booking.list_price_paise, locale),
                  })}
                </span>
              )}
          </dd>
          {booking.discount_paise > 0 && (
            <>
              <dt className="text-muted-foreground">{t.discount}</dt>
              <dd className="tabular-nums">−{formatPaise(booking.discount_paise, locale)}</dd>
            </>
          )}
          <dt className="font-semibold">{t.toPay}</dt>
          <dd className="font-semibold tabular-nums">{formatPaise(booking.final_paise, locale)}</dd>
        </dl>

        <CouponForm
          bookingId={booking.id}
          hasCoupon={booking.coupon_id !== null}
          messages={{ checkout: t, errors: messages.errors }}
        />

        <CheckoutActions
          bookingId={booking.id}
          amountLabel={formatPaise(booking.final_paise, locale)}
          isFree={booking.final_paise === 0}
          canUseWallet={wallet >= booking.final_paise}
          prefillPhone={profile.phone}
          prefillName={profile.fullName}
          messages={{ checkout: t, errors: messages.errors }}
        />
        <p className="text-xs text-muted-foreground">
          {formatMessage(t.walletBalance, { amount: formatPaise(wallet, locale) })}
        </p>
        <p className="text-xs text-muted-foreground">
          {formatMessage(t.cancellationPolicy, { hours: freeBeforeHours })}
        </p>
        <ReleaseHoldButton
          bookingId={booking.id}
          label={t.cancelHold}
          bookHref={localizedPath(locale, '/book')}
        />
      </CardContent>
    </Card>
  );
}
