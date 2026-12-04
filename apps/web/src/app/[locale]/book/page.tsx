import { addDays, formatMessage, toLocalDateTime, type Locale } from '@arena/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { SiteHeader } from '@/components/site-header';
import { getCurrentProfile } from '@/lib/auth';
import { getAvailability, getSessionAvailability, getSettingInt } from '@/lib/booking';
import { getVenue, listCourts, listSports } from '@/lib/catalogue';
import { formatDayLabel } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { listMyMemberships, membershipOn } from '@/lib/membership';
import { localizedPath, loginPathFor } from '@/lib/routes';
import { cn } from '@/lib/utils';
import { SlotPicker } from './slot-picker';
import { SessionPicker } from './session-picker';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.book.metaTitle };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function BookPage({ searchParams }: PageProps<'/[locale]/book'>) {
  const { locale, messages } = await getI18n();
  return (
    <div className="flex flex-1 flex-col">
      <SiteHeader locale={locale} messages={messages} />
      <main className="mx-auto grid w-full max-w-5xl gap-4 px-4 py-6">
        <div>
          <h1 className="text-2xl">{messages.book.title}</h1>
          <p className="text-muted-foreground">{messages.book.subtitle}</p>
        </div>
        <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
          <Availability locale={locale} searchParams={searchParams} />
        </Suspense>
      </main>
    </div>
  );
}

async function Availability({
  locale,
  searchParams,
}: {
  locale: Locale;
  searchParams: PageProps<'/[locale]/book'>['searchParams'];
}) {
  const params = await searchParams;
  const { messages } = await getI18n();
  const t = messages.book;
  const [venue, sports, courts, profile, memberWindow, otherWindow] = await Promise.all([
    getVenue(),
    listSports(),
    listCourts(),
    getCurrentProfile(),
    getSettingInt('booking.window_days.member'),
    getSettingInt('booking.window_days.non_member'),
  ]);
  const tz = venue.timezone;
  const today = toLocalDateTime(new Date(), tz).date;
  const isMember = profile
    ? membershipOn(await listMyMemberships(profile.id), today) !== null
    : false;
  const windowDays = isMember ? memberWindow : otherWindow;
  const lastDay = addDays(today, windowDays);
  const requested =
    typeof params.date === 'string' && ISO_DATE.test(params.date) ? params.date : today;
  const date = requested < today || requested > lastDay ? today : requested;
  const activeSports = sports.filter((s) => s.is_active);
  const sport = activeSports.find((s) => s.id === params.sport) ?? activeSports[0];
  if (!sport) return <p className="text-muted-foreground">{t.closed}</p>;

  const name = (row: { name_en: string; name_hi: string }) =>
    locale === 'hi' ? row.name_hi : row.name_en;
  const href = (query: { date?: string; sport?: string }) =>
    `${localizedPath(locale, '/book')}?${new URLSearchParams({
      date: query.date ?? date,
      sport: query.sport ?? sport.id,
    })}`;
  const days = Array.from({ length: windowDays + 1 }, (_, i) => addDays(today, i));
  const isCapacity = sport.booking_mode === 'capacity';
  const [slots, sessions] = await Promise.all([
    isCapacity ? Promise.resolve([]) : getAvailability(sport.id, date),
    isCapacity ? getSessionAvailability(sport.id, date) : Promise.resolve([]),
  ]);
  const sportCourts = courts
    .filter((c) => c.sport_id === sport.id && c.is_active)
    .map((c) => ({ id: c.id, name: name(c) }));

  return (
    <div className="grid gap-4">
      {activeSports.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {activeSports.map((s) => (
            <Link
              key={s.id}
              href={href({ sport: s.id })}
              className={cn(
                'rounded-full border px-3 py-1 text-sm',
                s.id === sport.id ? 'border-primary bg-primary text-primary-foreground' : '',
              )}
            >
              {name(s)}
            </Link>
          ))}
        </div>
      )}
      <nav aria-label={t.date} className="flex gap-2 overflow-x-auto pb-1">
        {days.map((day, i) => (
          <Link
            key={day}
            href={href({ date: day })}
            aria-current={day === date ? 'date' : undefined}
            className={cn(
              'min-w-24 shrink-0 rounded-lg border px-3 py-2 text-center text-sm',
              day === date
                ? 'border-primary bg-primary text-primary-foreground'
                : 'hover:border-primary',
            )}
          >
            <span className="block font-semibold">
              {i === 0 ? t.today : i === 1 ? t.tomorrow : formatDayLabel(day, locale)}
            </span>
          </Link>
        ))}
      </nav>
      <p className="text-xs text-muted-foreground">
        {formatMessage(t.windowNote, { days: windowDays })}
      </p>
      {isCapacity ? (
        <SessionPicker
          key={`${sport.id}:${date}`}
          locale={locale}
          timeZone={tz}
          sessions={sessions}
          isSignedIn={Boolean(profile)}
          loginHref={loginPathFor(locale, href({}))}
          messages={{ book: t, errors: messages.errors }}
        />
      ) : slots.length === 0 ? (
        <p className="text-muted-foreground">{t.closed}</p>
      ) : (
        <SlotPicker
          key={`${sport.id}:${date}`}
          locale={locale}
          date={date}
          timeZone={tz}
          slots={slots}
          courts={sportCourts}
          isSignedIn={Boolean(profile)}
          loginHref={loginPathFor(locale, href({}))}
          messages={{ book: t, errors: messages.errors }}
        />
      )}
    </div>
  );
}
