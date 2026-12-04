import { formatMessage, formatPaise, LOCALE_TAGS, toLocalDateTime } from '@arena/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ActionForm } from '@/components/admin/action-form';
import { Hidden, SelectField } from '@/components/admin/fields';
import { PrintButton } from '@/components/print-button';
import { Button } from '@/components/ui/button';
import { getVenue } from '@/lib/catalogue';
import { getI18n } from '@/lib/i18n';
import { createClient } from '@/lib/supabase/server';
import { recordSchoolPayment } from '../../../actions';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.academy.schoolStatement };
}

const MONTH = /^\d{4}-\d{2}$/;

/** One statement per school and month for tie-ups (README §7.7 "bulk invoice"); printable. */
export default async function SchoolStatementPage({
  params,
  searchParams,
}: PageProps<'/[locale]/admin/academy/schools/[id]'>) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const { locale, messages } = await getI18n();
  const t = messages.admin;
  const a = t.academy;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const supabase = await createClient();
  const [venue, school] = await Promise.all([
    getVenue(),
    supabase.from('schools').select('id, name, code').eq('id', id).maybeSingle(),
  ]);
  if (!school.data) notFound();
  const month =
    typeof query.month === 'string' && MONTH.test(query.month)
      ? query.month
      : toLocalDateTime(new Date(), venue.timezone).date.slice(0, 7);
  const { data: rows, error } = await supabase.rpc('school_invoice', {
    _school_id: id,
    _month: `${month}-01`,
  });
  if (error) throw error;
  const outstanding = rows.reduce((sum, r) => sum + r.amount_paise - r.paid_paise, 0);
  const total = rows.reduce((sum, r) => sum + r.amount_paise, 0);
  const monthLabel = new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T12:00:00Z`));
  const money = (paise: number) => formatPaise(paise, locale);

  return (
    <section className="grid gap-4">
      <form className="flex flex-wrap items-end gap-2 print:hidden">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          {a.month}
          <input
            type="month"
            name="month"
            defaultValue={month}
            className="h-9 rounded-md border px-2 text-sm text-foreground"
          />
        </label>
        <Button type="submit">{t.reports.show}</Button>
        <PrintButton label={a.print} />
      </form>

      <div className="grid gap-1">
        <p className="text-sm text-muted-foreground">{venue.name}</p>
        <h1 className="text-2xl">
          {formatMessage(a.statementTitle, { school: school.data.name, month: monthLabel })}
        </h1>
        <p className="text-sm text-muted-foreground">{school.data.code}</p>
      </div>

      {rows.length === 0 ? (
        <p className="text-muted-foreground">{a.noInvoices}</p>
      ) : (
        <table className="w-full border text-sm">
          <thead className="bg-muted text-left">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                {messages.academy.child}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {messages.academy.batch}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {messages.academy.amount}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {a.status}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.invoice_id} className="border-t">
                <td className="px-3 py-2">{r.child_name}</td>
                <td className="px-3 py-2">{locale === 'hi' ? r.batch_hi : r.batch_en}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(r.amount_paise)}</td>
                <td className="px-3 py-2">{messages.academy.invoiceStatus[r.status]}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 font-semibold">
            <tr>
              <th scope="row" colSpan={2} className="px-3 py-2 text-left">
                {t.reports.total}
              </th>
              <td className="px-3 py-2 text-right tabular-nums">{money(total)}</td>
              <td className="px-3 py-2">
                {formatMessage(a.outstanding, { amount: money(outstanding) })}
              </td>
            </tr>
          </tfoot>
        </table>
      )}

      {outstanding > 0 && (
        <div className="print:hidden">
          <ActionForm
            action={recordSchoolPayment}
            submitLabel={a.recordSchoolPayment}
            savedLabel={t.saved}
            errors={messages.errors}
          >
            <Hidden name="schoolId" value={id} />
            <Hidden name="month" value={month} />
            <Hidden name="idempotencyKey" value={crypto.randomUUID()} />
            <SelectField
              label={messages.staff.method}
              name="method"
              defaultValue="upi_counter"
              options={[
                { value: 'upi_counter', label: messages.staff.methods.upi_counter },
                { value: 'cash', label: messages.staff.methods.cash },
              ]}
            />
          </ActionForm>
        </div>
      )}
    </section>
  );
}
