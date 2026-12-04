import { dailyReportCsv, reportRange, toLocalDateTime } from '@arena/shared';
import { getDailyReport } from '@/lib/admin';
import { getVenue, isAdmin } from '@/lib/catalogue';

/** Daily report download for accountants (README §13 "Reports (CSV export)"). */
export async function GET(request: Request) {
  if (!(await isAdmin())) return new Response('Forbidden', { status: 403 });
  const venue = await getVenue();
  const today = toLocalDateTime(new Date(), venue.timezone).date;
  const { from, to } = reportRange(Object.fromEntries(new URL(request.url).searchParams), today);
  const csv = dailyReportCsv(await getDailyReport(from, to));
  return new Response(`\uFEFF${csv}`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="sports-arena-${from}-to-${to}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
