import {
  addDays,
  formatMessage,
  formatPaise,
  formatTstzRange,
  parseTstzRange,
  toLocalDateTime,
  totalReport,
  utilisationPercent,
} from '@arena/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Panel } from '@/components/admin/fields';
import { countActiveMembers, getDailyReport } from '@/lib/admin';
import { listBookingsInRange } from '@/lib/booking';
import { getVenue, listCourts } from '@/lib/catalogue';
import { formatDayLabel, formatTime } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { localizedPath } from '@/lib/routes';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.title };
}

const SECTIONS = ['calendar', 'reports', 'customers', 'coupons', 'pricing', 'settings'] as const;
const UPCOMING_HOURS = 3;

/** Admin dashboard (README §13): today's money, utilisation and what starts next. */
export default async function AdminHome() {
  const { locale, messages } = await getI18n();
  const t = messages.admin;
  const d = t.dashboard;
  const venue = await getVenue();
  const tz = venue.timezone;
  const now = new Date();
  const today = toLocalDateTime(now, tz).date;
  const [week, members, upcoming, courts] = await Promise.all([
    getDailyReport(addDays(today, -6), today),
    countActiveMembers(today),
    listBookingsInRange(
      formatTstzRange({ start: now, end: new Date(now.getTime() + UPCOMING_HOURS * 3_600_000) }),
    ),
    listCourts(),
  ]);
  const todayRow = week.at(-1);
  const todayTotals = totalReport(todayRow ? [todayRow] : []);
  const courtName = new Map(
    courts.map((c) => [c.id, locale === 'hi' ? c.name_hi : c.name_en] as const),
  );
  const starting = upcoming.filter((b) => b.status === 'confirmed' || b.status === 'checked_in');
  const money = (paise: number) => formatPaise(paise, locale);

  const tiles = [
    {
      label: d.collected,
      value: money(todayTotals.collected_paise),
      sub: formatMessage(d.online, {
        amount: money(todayTotals.online_paise),
        amount2: money(todayTotals.counter_paise),
      }),
    },
    { label: d.bookings, value: String(todayTotals.bookings) },
    { label: d.utilisation, value: `${todayTotals.utilisation_percent}%` },
    { label: d.noShows, value: String(todayTotals.no_shows) },
    { label: d.members, value: String(members) },
  ];

  return (
    <div className="grid gap-6">
      <h1 className="text-2xl">
        {t.title} · {d.today}
      </h1>
      <ul className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map((tile) => (
          <li key={tile.label}>
            <Panel className="h-full">
              <p className="text-sm text-muted-foreground">{tile.label}</p>
              <p className="font-heading text-2xl font-bold tabular-nums">{tile.value}</p>
              {tile.sub && <p className="text-xs text-muted-foreground">{tile.sub}</p>}
            </Panel>
          </li>
        ))}
      </ul>

      <section className="grid gap-2">
        <h2 className="text-lg">{d.next}</h2>
        {starting.length === 0 ? (
          <p className="text-sm text-muted-foreground">{d.noUpcoming}</p>
        ) : (
          <ul className="grid gap-1 text-sm">
            {starting.map((b) => {
              const range = parseTstzRange(b.time_range);
              return (
                <li key={b.id} className="flex flex-wrap gap-x-3">
                  <span className="tabular-nums">
                    {range ? formatTime(range.start, locale, tz) : ''}
                  </span>
                  <span>{courtName.get(b.resource_id)}</span>
                  <span className="text-muted-foreground">
                    {b.customer_name ?? messages.bookings.status[b.status]}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="grid gap-2">
        <h2 className="text-lg">{d.last7}</h2>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.reports.date}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.reports.bookings}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.reports.utilisation}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {d.collected}
                </th>
              </tr>
            </thead>
            <tbody>
              {week.map((row) => (
                <tr key={row.day} className="border-t">
                  <td className="px-3 py-2">{formatDayLabel(row.day, locale)}</td>
                  <td className="px-3 py-2 tabular-nums">{row.bookings}</td>
                  <td className="px-3 py-2 tabular-nums">
                    {utilisationPercent(row.booked_minutes, row.open_minutes)}%
                  </td>
                  <td className="px-3 py-2 tabular-nums">
                    {money(row.online_paise + row.counter_paise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {SECTIONS.map((section) => (
          <li key={section}>
            <Link
              href={localizedPath(locale, `/admin/${section}`)}
              className="block h-full rounded-lg border bg-card p-4 font-heading text-lg font-bold hover:border-primary"
            >
              {t.nav[section]}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
