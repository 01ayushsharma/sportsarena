import type { Metadata } from 'next';
import Link from 'next/link';
import { AdminSection } from '@/components/admin/fields';
import { Button } from '@/components/ui/button';
import { AUDIT_PAGE_SIZE, listAudit, listProfileNames } from '@/lib/admin';
import { getVenue } from '@/lib/catalogue';
import { formatDate, formatTime } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { localizedPath } from '@/lib/routes';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.nav.audit };
}

const ENTITIES = [
  'app_settings',
  'pricing_rules',
  'sports',
  'resources',
  'operating_hours',
  'resource_blocks',
  'coupons',
  'membership_plans',
  'user_roles',
  'batches',
  'schools',
  'coach_verifications',
  'session_schedule',
  'venues',
] as const;

/** Changed fields only, so admins can see what moved without reading whole rows. */
function changedFields(diff: unknown): string {
  const { old: before, new: after } = (diff ?? {}) as {
    old?: Record<string, unknown>;
    new?: Record<string, unknown>;
  };
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  keys.delete('updated_at');
  keys.delete('created_at');
  const parts: string[] = [];
  for (const key of keys) {
    const a = JSON.stringify(before?.[key]);
    const b = JSON.stringify(after?.[key]);
    if (a === b) continue;
    parts.push(before && after ? `${key}: ${a} → ${b}` : `${key}: ${b ?? a}`);
  }
  return parts.join(' · ');
}

export default async function AuditPage({ searchParams }: PageProps<'/[locale]/admin/audit'>) {
  const params = await searchParams;
  const { locale, messages } = await getI18n();
  const t = messages.admin;
  const a = t.audit;
  const entity = ENTITIES.find((e) => e === params.entity) ?? null;
  const before =
    typeof params.before === 'string' && !Number.isNaN(Date.parse(params.before))
      ? params.before
      : null;
  const [rows, venue] = await Promise.all([listAudit(entity, before), getVenue()]);
  const names = await listProfileNames([
    ...new Set(rows.flatMap((r) => (r.actor_id ? [r.actor_id] : []))),
  ]);
  const tz = venue.timezone;
  const older = rows.length === AUDIT_PAGE_SIZE ? rows.at(-1)?.at : null;

  return (
    <AdminSection title={t.nav.audit}>
      <form className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          {a.entity}
          <select
            name="entity"
            defaultValue={entity ?? ''}
            className="h-9 rounded-md border px-2 text-sm text-foreground"
          >
            <option value="">{a.all}</option>
            {ENTITIES.map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit">{t.reports.show}</Button>
      </form>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted text-left">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                {a.when}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {a.who}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {a.action}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {a.changes}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const at = new Date(row.at);
              return (
                <tr key={row.id} className="border-t align-top">
                  <td className="px-3 py-2 whitespace-nowrap">
                    {formatDate(at, locale, tz)} {formatTime(at, locale, tz)}
                  </td>
                  <td className="px-3 py-2">{row.actor_id ? names.get(row.actor_id) : '—'}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {row.action} {row.entity}
                  </td>
                  <td className="max-w-xl px-3 py-2 break-words text-muted-foreground">
                    {changedFields(row.diff)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && <p className="text-muted-foreground">{t.none}</p>}
      {older && (
        <Button asChild variant="outline" className="justify-self-start">
          <Link
            href={`${localizedPath(locale, '/admin/audit')}?${new URLSearchParams({
              ...(entity ? { entity } : {}),
              before: older,
            })}`}
          >
            {a.older}
          </Link>
        </Button>
      )}
    </AdminSection>
  );
}
