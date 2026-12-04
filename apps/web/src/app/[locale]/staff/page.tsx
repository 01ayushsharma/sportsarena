import { formatMessage, formatPaise, toLocalDateTime, type Locale } from '@arena/shared';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { SiteHeader } from '@/components/site-header';
import { getCurrentProfile } from '@/lib/auth';
import {
  findCounterBookings,
  getAvailability,
  getCashCollected,
  getOpenCashSession,
  getSessionAvailability,
} from '@/lib/booking';
import { getVenue, listCourts, listSports } from '@/lib/catalogue';
import { formatTime } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { localizedPath, loginPathFor } from '@/lib/routes';
import { CheckInPanel } from './checkin-panel';
import { CollectFeeForm } from './collect-fee';
import { CashSessionPanel, PoolWalkInForm, SellMembershipForm, WalkInForm } from './staff-forms';
import { listPlans } from '@/lib/membership';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.staff.metaTitle };
}

export default async function StaffPage() {
  const { locale, messages } = await getI18n();
  return (
    <div className="flex flex-1 flex-col">
      <SiteHeader locale={locale} messages={messages} />
      <main className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-6">
        <h1 className="text-2xl">{messages.staff.title}</h1>
        <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
          <Counter locale={locale} />
        </Suspense>
      </main>
    </div>
  );
}

async function Counter({ locale }: { locale: Locale }) {
  const { messages } = await getI18n();
  const t = messages.staff;
  const profile = await getCurrentProfile();
  if (!profile) redirect(loginPathFor(locale, localizedPath(locale, '/staff')));
  if (!profile.roles.some((r) => r === 'staff' || r === 'admin')) {
    return (
      <p role="alert" className="text-destructive-text">
        {t.forbidden}
      </p>
    );
  }

  const [venue, sports, courts, session, plans] = await Promise.all([
    getVenue(),
    listSports(),
    listCourts(),
    getOpenCashSession(profile.id),
    listPlans(),
  ]);
  const tz = venue.timezone;
  const today = toLocalDateTime(new Date(), tz).date;
  const name = (row: { name_en: string; name_hi: string }) =>
    locale === 'hi' ? row.name_hi : row.name_en;
  // Courts/tables are sold by the slot; capacity sports (pool) by the seat in a session.
  const activeSports = sports.filter((s) => s.is_active && s.booking_mode === 'exclusive');
  const poolSports = sports.filter((s) => s.is_active && s.booking_mode === 'capacity');
  const [availability, bookings, collected, sessions] = await Promise.all([
    Promise.all(activeSports.map((s) => getAvailability(s.id, today))).then((all) => all.flat()),
    findCounterBookings(),
    session ? getCashCollected(session.id) : Promise.resolve(0),
    Promise.all(poolSports.map((s) => getSessionAvailability(s.id, today))).then((all) =>
      all.flat(),
    ),
  ]);
  const now = new Date();
  const openSessions = sessions
    .filter((s) => new Date(s.ends_at) > now && s.seats_left > 0 && s.price_paise !== null)
    .map((s) => ({
      id: s.session_id,
      seatsLeft: s.seats_left,
      label: `${formatTime(new Date(s.starts_at), locale, tz)} · ${messages.book.audiences[s.audience]} · ${formatMessage(messages.book.spotsLeft, { count: s.seats_left })} · ${formatMessage(messages.book.perPerson, { amount: formatPaise(s.price_paise!, locale) })}`,
    }));
  const courtName = new Map(courts.map((c) => [c.id, name(c)]));
  // Walk-ins may start a slot that is already under way; only finished slots are excluded.
  const freeSlots = availability
    .filter((s) => s.status === 'free' && new Date(s.ends_at) > now && s.price_paise !== null)
    .map((s) => ({
      resourceId: s.resource_id,
      startsAt: s.starts_at,
      label: `${courtName.get(s.resource_id) ?? ''} · ${formatTime(new Date(s.starts_at), locale, tz)} · ${formatPaise(s.price_paise!, locale)}`,
    }));

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <CashSessionPanel
        locale={locale}
        session={
          session
            ? {
                summary: formatMessage(t.sessionOpenSince, {
                  time: formatTime(new Date(session.opened_at), locale, tz),
                  amount: formatPaise(session.opening_float_paise, locale),
                }),
                expected: formatMessage(t.expectedCash, {
                  amount: formatPaise(session.opening_float_paise + collected, locale),
                }),
              }
            : null
        }
        messages={{ staff: t, errors: messages.errors }}
      />
      <WalkInForm
        locale={locale}
        slots={freeSlots}
        messages={{ staff: t, errors: messages.errors }}
      />
      {poolSports.length > 0 && (
        <PoolWalkInForm
          key={openSessions.map((s) => `${s.id}:${s.seatsLeft}`).join()}
          locale={locale}
          sessions={openSessions}
          messages={{ staff: t, errors: messages.errors }}
        />
      )}
      <SellMembershipForm
        locale={locale}
        plans={plans
          .filter((p) => p.is_active)
          .map((p) => ({ id: p.id, label: `${name(p)} · ${formatPaise(p.price_paise, locale)}` }))}
        messages={{ staff: t, errors: messages.errors }}
      />
      <CollectFeeForm
        locale={locale}
        messages={{ staff: t, academy: messages.academy, errors: messages.errors }}
      />
      <section className="lg:col-span-2">
        <CheckInPanel
          locale={locale}
          timeZone={tz}
          courtNames={Object.fromEntries(courtName)}
          initialRows={bookings}
          messages={{ staff: t, errors: messages.errors, status: messages.bookings.status }}
        />
      </section>
    </div>
  );
}
