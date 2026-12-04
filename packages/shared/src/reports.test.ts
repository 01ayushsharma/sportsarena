import { describe, expect, it } from 'vitest';
import {
  dailyReportCsv,
  reportRange,
  toCsv,
  totalReport,
  utilisationPercent,
  type DailyReportRow,
} from './reports';

const row = (overrides: Partial<DailyReportRow> = {}): DailyReportRow => ({
  day: '2026-10-27',
  bookings: 3,
  booked_minutes: 180,
  open_minutes: 960,
  no_shows: 1,
  cancellations: 0,
  online_paise: 60000,
  counter_paise: 30000,
  wallet_spent_paise: 0,
  refunds_to_wallet_paise: 0,
  new_customers: 2,
  ...overrides,
});

describe('reportRange', () => {
  it('defaults to 30 days, swaps reversed dates and caps at a year', () => {
    expect(reportRange({}, '2026-10-27')).toEqual({ from: '2026-09-28', to: '2026-10-27' });
    expect(reportRange({ from: '2026-10-27', to: '2026-10-01' }, '2026-10-27')).toEqual({
      from: '2026-10-01',
      to: '2026-10-27',
    });
    expect(reportRange({ from: '2020-01-01', to: '2026-10-27' }, '2026-10-27').from).toBe(
      '2025-10-26',
    );
    expect(reportRange({ from: 'x', to: ['a'] }, '2026-10-27').to).toBe('2026-10-27');
  });
});

describe('utilisationPercent', () => {
  it('rounds, caps at 100 and handles closed days', () => {
    expect(utilisationPercent(180, 960)).toBe(19);
    expect(utilisationPercent(2000, 960)).toBe(100);
    expect(utilisationPercent(0, 0)).toBe(0);
  });
});

describe('totalReport', () => {
  it('sums rows and derives money collected and utilisation', () => {
    const totals = totalReport([row(), row({ booked_minutes: 780, online_paise: 0 })]);
    expect(totals).toMatchObject({
      bookings: 6,
      collected_paise: 120000,
      utilisation_percent: 50,
    });
  });
});

describe('toCsv', () => {
  it('quotes separators and neutralises spreadsheet formulas', () => {
    expect(toCsv([['a,b', 'say "hi"', null, 5, '=HYPERLINK("x")', '-1']])).toBe(
      `"a,b","say ""hi""",,5,"'=HYPERLINK(""x"")",'-1\r\n`,
    );
  });
});

describe('dailyReportCsv', () => {
  it('writes rupees and hours', () => {
    const [header, line] = dailyReportCsv([row()]).trim().split('\r\n');
    expect(header?.startsWith('date,bookings,booked_hours')).toBe(true);
    expect(line).toBe('2026-10-27,3,3.00,16.00,19,1,0,600.00,300.00,900.00,0.00,0.00,2');
  });
});
