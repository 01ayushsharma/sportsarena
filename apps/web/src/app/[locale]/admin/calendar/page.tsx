import {
  addDays,
  buildDaySlots,
  formatPaise,
  formatTstzRange,
  minutesToTime,
  parseTstzRange,
  rangesOverlap,
  resolvePrice,
  timeToMinutes,
  toLocalDateTime,
  zonedTimeToUtc,
} from '@arena/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { AdminSection } from '@/components/admin/fields';
import { listBookingsInRange } from '@/lib/booking';
import {
  getVenue,
  listBlocks,
  listCourts,
  listOperatingHours,
  listPricingRules,
  listSports,
  toPricingRule,
} from '@/lib/catalogue';
import { formatDate } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { localizedPath } from '@/lib/routes';
import { cn } from '@/lib/utils';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.nav.calendar };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function CalendarPage({
  searchParams,
}: PageProps<'/[locale]/admin/calendar'>) {
  const params = await searchParams;
  const { locale, messages } = await getI18n();
  const t = messages.admin;
  const venue = await getVenue();
  const tz = venue.timezone;
  const today = toLocalDateTime(new Date(), tz).date;
  const date = typeof params.date === 'string' && ISO_DATE.test(params.date) ? params.date : today;

  const [sports, courts, hours, rules] = await Promise.all([
    listSports(),
    listCourts(),
    listOperatingHours(),
    listPricingRules(),
  ]);
  const activeSports = sports.filter((s) => s.is_active);
  const sport = activeSports.find((s) => s.id === params.sport) ?? activeSports[0];
  const name = (row: { name_en: string; name_hi: string }) =>
    locale === 'hi' ? row.name_hi : row.name_en;
  const href = (query: { date?: string; sport?: string }) =>
    `${localizedPath(locale, '/admin/calendar')}?${new URLSearchParams({
      date: query.date ?? date,
      ...(sport ? { sport: query.sport ?? sport.id } : {}),
    })}`;

  if (!sport) {
    return (
      <AdminSection title={t.nav.calendar} hint={t.hints.calendar}>
        <p className="text-muted-foreground">{t.none}</p>
      </AdminSection>
    );
  }

  const dayStart = zonedTimeToUtc(date, '00:00', tz);
  const dayOfWeek = toLocalDateTime(dayStart, tz).dayOfWeek;
  const dayHours = hours.find((h) => h.sport_id === sport.id && h.day_of_week === dayOfWeek);
  const sportCourts = courts.filter((c) => c.sport_id === sport.id && c.is_active);
  const dayRange = formatTstzRange({
    start: dayStart,
    end: zonedTimeToUtc(addDays(date, 1), '00:00', tz),
  });
  const [blockRows, bookingRows] = await Promise.all([
    listBlocks(dayRange),
    listBookingsInRange(dayRange),
  ]);
  const blocks = blockRows.flatMap((b) => {
    const range = parseTstzRange(b.time_range);
    return range ? [{ ...b, range }] : [];
  });
  const now = new Date();
  const bookings = bookingRows.flatMap((b) => {
    const range = parseTstzRange(b.time_range);
    const liveHold =
      b.status !== 'held' || (b.hold_expires_at && new Date(b.hold_expires_at) > now);
    return range && liveHold ? [{ ...b, range }] : [];
  });
  const pricing = rules.map(toPricingRule);
  const slots = dayHours
    ? buildDaySlots(
        timeToMinutes(dayHours.open_time),
        timeToMinutes(dayHours.close_time),
        sport.slot_minutes,
      )
    : [];

  return (
    <AdminSection title={t.nav.calendar} hint={t.hints.calendar}>
      <div className="flex flex-wrap items-center gap-2">
        {activeSports.map((s) => (
          <Link
            key={s.id}
            href={href({ sport: s.id })}
            className={cn(
              'rounded-full border px-3 py-1 text-sm',
              s.id === sport.id
                ? 'border-primary bg-primary text-primary-foreground'
                : 'hover:border-primary',
            )}
          >
            {name(s)}
          </Link>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <Link
          href={href({ date: addDays(date, -1) })}
          className="rounded-md border px-3 py-1 text-sm"
          aria-label={t.calendar.previous}
        >
          ‹
        </Link>
        <p className="font-medium">{formatDate(dayStart, locale, tz)}</p>
        <Link
          href={href({ date: addDays(date, 1) })}
          className="rounded-md border px-3 py-1 text-sm"
          aria-label={t.calendar.next}
        >
          ›
        </Link>
      </div>

      {slots.length === 0 && <p className="text-muted-foreground">{t.calendar.closed}</p>}
      {slots.length > 0 && sportCourts.length === 0 && (
        <p className="text-muted-foreground">{t.calendar.noCourts}</p>
      )}
      {slots.length > 0 && sportCourts.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[480px] border-collapse text-sm">
            <thead>
              <tr className="bg-muted">
                <th scope="col" className="w-20 px-3 py-2 text-left font-medium">
                  {t.calendar.time}
                </th>
                {sportCourts.map((court) => (
                  <th key={court.id} scope="col" className="px-3 py-2 text-left font-medium">
                    {name(court)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {slots.map((slot) => {
                const start = zonedTimeToUtc(date, minutesToTime(slot.start), tz);
                const end = zonedTimeToUtc(date, minutesToTime(slot.end), tz);
                return (
                  <tr key={slot.start} className="border-t">
                    <th
                      scope="row"
                      className="px-3 py-2 text-left font-normal tabular-nums text-muted-foreground"
                    >
                      {minutesToTime(slot.start)}
                    </th>
                    {sportCourts.map((court) => {
                      const block = blocks.find(
                        (b) => b.resource_id === court.id && rangesOverlap(b.range, { start, end }),
                      );
                      if (block) {
                        return (
                          <td
                            key={court.id}
                            className="bg-[repeating-linear-gradient(45deg,var(--muted),var(--muted)_6px,var(--border)_6px,var(--border)_12px)] px-3 py-2"
                          >
                            <span className="font-medium">{t.calendar.blocked}</span>
                            {block.reason && (
                              <span className="block text-xs text-muted-foreground">
                                {block.reason}
                              </span>
                            )}
                          </td>
                        );
                      }
                      const booking = bookings.find(
                        (b) => b.resource_id === court.id && rangesOverlap(b.range, { start, end }),
                      );
                      if (booking) {
                        return (
                          <td
                            key={court.id}
                            className={cn(
                              'px-3 py-2',
                              booking.status === 'held' ? 'bg-muted' : 'bg-cta/40',
                            )}
                          >
                            <span className="font-medium">
                              {booking.status === 'held'
                                ? t.calendar.held
                                : messages.bookings.status[booking.status]}
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {booking.booking_type === 'walk_in'
                                ? `${t.calendar.walkIn}${booking.customer_name ? ` · ${booking.customer_name}` : ''}`
                                : formatPaise(booking.final_paise, locale)}
                            </span>
                          </td>
                        );
                      }
                      const price = resolvePrice(pricing, {
                        resourceId: court.id,
                        sportId: sport.id,
                        startsAt: start,
                        endsAt: end,
                        timeZone: tz,
                      });
                      return (
                        <td key={court.id} className="px-3 py-2">
                          {price ? (
                            <span className="inline-flex items-center gap-2">
                              <span className="tabular-nums">
                                {formatPaise(price.pricePaise, locale)}
                              </span>
                              {price.daypart === 'peak' && (
                                <span className="rounded bg-primary px-1.5 py-0.5 text-xs font-semibold text-cta">
                                  {t.dayparts.peak}
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">{t.calendar.noPrice}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </AdminSection>
  );
}
