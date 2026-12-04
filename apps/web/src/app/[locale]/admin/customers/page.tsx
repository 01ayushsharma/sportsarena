import { formatMessage, formatPaise, ROLES } from '@arena/shared';
import type { Metadata } from 'next';
import { ActionForm } from '@/components/admin/action-form';
import { AdminSection, Hidden, Panel, SelectField, TextField } from '@/components/admin/fields';
import { Button } from '@/components/ui/button';
import { findCustomers } from '@/lib/admin';
import { formatDayLabel } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { adjustWallet, grantRole, liftRestriction, revokeRole } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.nav.customers };
}

export default async function CustomersPage({
  searchParams,
}: PageProps<'/[locale]/admin/customers'>) {
  const params = await searchParams;
  const { locale, messages } = await getI18n();
  const t = messages.admin;
  const c = t.customers;
  const query = typeof params.q === 'string' ? params.q.slice(0, 80) : '';
  const customers = await findCustomers(query);
  const formProps = { savedLabel: t.saved, errors: messages.errors };

  return (
    <AdminSection title={t.nav.customers}>
      <form className="flex flex-wrap items-end gap-2" role="search">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          {c.search}
          <input
            name="q"
            defaultValue={query}
            maxLength={80}
            className="h-9 w-64 rounded-md border px-2 text-sm text-foreground"
          />
        </label>
        <Button type="submit">{c.searchButton}</Button>
      </form>

      {customers.length === 0 && <p className="text-muted-foreground">{c.none}</p>}
      <ul className="grid gap-3">
        {customers.map((customer) => (
          <li key={customer.id}>
            <Panel className="grid gap-3">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 className="text-lg">{customer.full_name ?? '—'}</h2>
                <span className="tabular-nums">{customer.phone}</span>
                {customer.is_member && (
                  <span className="rounded bg-primary px-2 text-xs text-primary-foreground">
                    {c.member}
                  </span>
                )}
                {customer.status === 'restricted' && (
                  <span className="rounded bg-destructive/10 px-2 text-xs text-destructive-text">
                    {c.restricted}
                  </span>
                )}
                <span className="text-xs text-muted-foreground">
                  {formatMessage(c.joined, {
                    date: formatDayLabel(customer.created_at.slice(0, 10), locale),
                  })}
                </span>
              </div>
              <p className="text-sm text-muted-foreground">
                {formatMessage(c.stats, {
                  bookings: customer.bookings,
                  noShows: customer.no_shows,
                  wallet: formatPaise(customer.wallet_paise, locale),
                })}
              </p>

              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{c.roles}:</span>
                {customer.roles.map((role) => (
                  <ActionForm
                    key={role}
                    action={revokeRole}
                    submitLabel={formatMessage(c.revoke, {
                      role: messages.roles[role as (typeof ROLES)[number]] ?? role,
                    })}
                    variant="outline"
                    {...formProps}
                  >
                    <Hidden name="userId" value={customer.id} />
                    <Hidden name="role" value={role} />
                  </ActionForm>
                ))}
              </div>

              <div className="flex flex-wrap gap-6">
                <ActionForm action={grantRole} submitLabel={c.grant} {...formProps}>
                  <Hidden name="userId" value={customer.id} />
                  <SelectField
                    label={c.roles}
                    name="role"
                    options={ROLES.filter((r) => !customer.roles.includes(r)).map((r) => ({
                      value: r,
                      label: messages.roles[r],
                    }))}
                  />
                </ActionForm>
                <ActionForm
                  action={adjustWallet}
                  submitLabel={c.apply}
                  resetOnSuccess
                  {...formProps}
                >
                  <Hidden name="userId" value={customer.id} />
                  <TextField label={c.walletAdjust} name="amount" className="w-56" />
                </ActionForm>
                {customer.status === 'restricted' && (
                  <ActionForm
                    action={liftRestriction}
                    submitLabel={c.liftRestriction}
                    variant="outline"
                    {...formProps}
                  >
                    <Hidden name="userId" value={customer.id} />
                  </ActionForm>
                )}
              </div>
            </Panel>
          </li>
        ))}
      </ul>
    </AdminSection>
  );
}
