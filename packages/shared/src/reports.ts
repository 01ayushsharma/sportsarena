import { addDays } from './time';

/** One row of `admin_daily_report`. Money in integer paise. */
export type DailyReportRow = {
  day: string;
  bookings: number;
  booked_minutes: number;
  open_minutes: number;
  no_shows: number;
  cancellations: number;
  online_paise: number;
  counter_paise: number;
  wallet_spent_paise: number;
  refunds_to_wallet_paise: number;
  new_customers: number;
};

/** One row of `admin_find_customers`. */
export type CustomerRow = {
  id: string;
  full_name: string | null;
  phone: string | null;
  status: 'active' | 'restricted' | 'deleted';
  roles: string[];
  created_at: string;
  bookings: number;
  no_shows: number;
  wallet_paise: number;
  is_member: boolean;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const REPORT_MAX_DAYS = 366;

/** Validated report range from query params (default: the last 30 days, at most a year). */
export function reportRange(
  params: Record<string, string | string[] | undefined>,
  today: string,
): { from: string; to: string } {
  const pick = (v: unknown) => (typeof v === 'string' && ISO_DATE.test(v) ? v : null);
  let to = pick(params.to) ?? today;
  let from = pick(params.from) ?? addDays(to, -29);
  if (from > to) [from, to] = [to, from];
  if (addDays(from, REPORT_MAX_DAYS) < to) from = addDays(to, -REPORT_MAX_DAYS);
  return { from, to };
}

/** Whole-percent utilisation; 0 when nothing was open. */
export function utilisationPercent(bookedMinutes: number, openMinutes: number): number {
  if (openMinutes <= 0) return 0;
  return Math.round((Math.min(bookedMinutes, openMinutes) * 100) / openMinutes);
}

export type ReportTotals = Omit<DailyReportRow, 'day'> & {
  collected_paise: number;
  utilisation_percent: number;
};

export function totalReport(rows: readonly DailyReportRow[]): ReportTotals {
  const sum = (key: keyof Omit<DailyReportRow, 'day'>) =>
    rows.reduce((total, row) => total + row[key], 0);
  const totals = {
    bookings: sum('bookings'),
    booked_minutes: sum('booked_minutes'),
    open_minutes: sum('open_minutes'),
    no_shows: sum('no_shows'),
    cancellations: sum('cancellations'),
    online_paise: sum('online_paise'),
    counter_paise: sum('counter_paise'),
    wallet_spent_paise: sum('wallet_spent_paise'),
    refunds_to_wallet_paise: sum('refunds_to_wallet_paise'),
    new_customers: sum('new_customers'),
  };
  return {
    ...totals,
    collected_paise: totals.online_paise + totals.counter_paise,
    utilisation_percent: utilisationPercent(totals.booked_minutes, totals.open_minutes),
  };
}

/** RFC 4180 CSV. Cells that a spreadsheet would run as a formula are prefixed with `'`. */
export function toCsv(rows: readonly (readonly (string | number | null)[])[]): string {
  const cell = (value: string | number | null) => {
    if (value === null) return '';
    let text = String(value);
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** Daily report as CSV with rupee amounts (two decimals) for accountants. */
export function dailyReportCsv(rows: readonly DailyReportRow[]): string {
  const rupees = (paise: number) => (paise / 100).toFixed(2);
  return toCsv([
    [
      'date',
      'bookings',
      'booked_hours',
      'open_hours',
      'utilisation_percent',
      'no_shows',
      'cancellations',
      'online_inr',
      'counter_inr',
      'collected_inr',
      'wallet_spent_inr',
      'refunds_to_wallet_inr',
      'new_customers',
    ],
    ...rows.map((r) => [
      r.day,
      r.bookings,
      (r.booked_minutes / 60).toFixed(2),
      (r.open_minutes / 60).toFixed(2),
      utilisationPercent(r.booked_minutes, r.open_minutes),
      r.no_shows,
      r.cancellations,
      rupees(r.online_paise),
      rupees(r.counter_paise),
      rupees(r.online_paise + r.counter_paise),
      rupees(r.wallet_spent_paise),
      rupees(r.refunds_to_wallet_paise),
      r.new_customers,
    ]),
  ]);
}
