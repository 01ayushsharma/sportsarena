import {
  formatPaise,
  reportRange,
  toLocalDateTime,
  totalReport,
  utilisationPercent,
  type DailyReportRow,
} from '@arena/shared';
import type { Metadata } from 'next';
import { AdminSection } from '@/components/admin/fields';
import { Button } from '@/components/ui/button';
import { getDailyReport, getHourlyFill } from '@/lib/admin';
import { getVenue } from '@/lib/catalogue';
import { formatDayLabel } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { localizedPath } from '@/lib/routes';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.nav.reports };
}

export default async function ReportsPage({ searchParams }: PageProps<'/[locale]/admin/reports'>) {
  const params = await searchParams;
  const { locale, messages } = await getI18n();
  const t = messages.admin;
  const r = t.reports;
  const venue = await getVenue();
  const today = toLocalDateTime(new Date(), venue.timezone).date;
  const { from, to } = reportRange(params, today);
  const [rows, hourly] = await Promise.all([getDailyReport(from, to), getHourlyFill(from, to)]);
  const totals = totalReport(rows);
  const money = (paise: number) => formatPaise(paise, locale);
  const csvHref = `${localizedPath(locale, '/admin/reports/csv')}?${new URLSearchParams({ from, to })}`;

  const cells = (row: Omit<DailyReportRow, 'day'>) => [
    row.bookings,
    `${utilisationPercent(row.booked_minutes, row.open_minutes)}%`,
    row.no_shows,
    row.cancellations,
    money(row.online_paise),
    money(row.counter_paise),
    money(row.wallet_spent_paise),
    money(row.refunds_to_wallet_paise),
    row.new_customers,
  ];
  const headers = [
    r.date,
    r.bookings,
    r.utilisation,
    r.noShows,
    r.cancellations,
    r.online,
    r.counter,
    r.walletSpent,
    r.refunds,
    r.newCustomers,
  ];

  return (
    <AdminSection title={t.nav.reports} hint={r.reconcile}>
      <form className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          {r.from}
          <input
            type="date"
            name="from"
            defaultValue={from}
            className="h-9 rounded-md border px-2 text-sm text-foreground"
          />
        </label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          {r.to}
          <input
            type="date"
            name="to"
            defaultValue={to}
            className="h-9 rounded-md border px-2 text-sm text-foreground"
          />
        </label>
        <Button type="submit">{r.show}</Button>
        <Button asChild variant="outline">
          <a href={csvHref} download>
            {r.download}
          </a>
        </Button>
      </form>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted text-left">
            <tr>
              {headers.map((h) => (
                <th key={h} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.day} className="border-t">
                <th scope="row" className="px-3 py-2 text-left font-normal whitespace-nowrap">
                  {formatDayLabel(row.day, locale)}
                </th>
                {cells(row).map((value, i) => (
                  <td key={headers[i + 1]} className="px-3 py-2 tabular-nums">
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 font-semibold">
            <tr>
              <th scope="row" className="px-3 py-2 text-left">
                {r.total}
              </th>
              {cells(totals).map((value, i) => (
                <td key={headers[i + 1]} className="px-3 py-2 tabular-nums">
                  {value}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>

      <section className="grid gap-2">
        <h2 className="text-lg">{r.hourly}</h2>
        <ul className="grid gap-1 text-sm">
          {hourly.map((h) => {
            const percent = utilisationPercent(h.booked_minutes, h.open_minutes);
            return (
              <li key={h.hour} className="grid grid-cols-[3.5rem_1fr_3rem] items-center gap-2">
                <span className="tabular-nums">{String(h.hour).padStart(2, '0')}:00</span>
                <span className="h-3 rounded bg-muted" aria-hidden>
                  <span className="block h-3 rounded bg-primary" style={{ width: `${percent}%` }} />
                </span>
                <span className="text-right tabular-nums">{percent}%</span>
              </li>
            );
          })}
        </ul>
      </section>
    </AdminSection>
  );
}
