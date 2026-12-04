import {
  addDays,
  formatTstzRange,
  parseTstzRange,
  toLocalDateTime,
  zonedTimeToUtc,
} from '@arena/shared';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import { ActionForm } from '@/components/admin/action-form';
import { AdminSection, Hidden, Panel, SelectField, TextField } from '@/components/admin/fields';
import { getVenue, listBlocks, listCourts } from '@/lib/catalogue';
import { formatDate, formatTime } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { deleteBlock, saveBlock } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.nav.blocks };
}

const UPCOMING_DAYS = 60;

export default async function BlocksPage() {
  await connection();
  const { locale, messages } = await getI18n();
  const t = messages.admin;
  const venue = await getVenue();
  const today = toLocalDateTime(new Date(), venue.timezone).date;
  const window = formatTstzRange({
    start: zonedTimeToUtc(today, '00:00', venue.timezone),
    end: zonedTimeToUtc(addDays(today, UPCOMING_DAYS), '00:00', venue.timezone),
  });
  const [courts, blocks] = await Promise.all([listCourts(), listBlocks(window)]);
  const courtName = new Map(courts.map((c) => [c.id, locale === 'hi' ? c.name_hi : c.name_en]));

  const upcoming = blocks
    .map((b) => ({ ...b, range: parseTstzRange(b.time_range) }))
    .filter((b) => b.range !== null)
    .sort((a, b) => a.range!.start.getTime() - b.range!.start.getTime());

  return (
    <AdminSection title={t.nav.blocks} hint={t.hints.blocks}>
      {upcoming.length === 0 && <p className="text-muted-foreground">{t.none}</p>}
      {upcoming.map((block) => (
        <Panel key={block.id} className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <p className="font-medium">
              {courtName.get(block.resource_id)} ·{' '}
              {formatDate(block.range!.start, locale, venue.timezone)}
            </p>
            <p className="text-muted-foreground">
              {formatTime(block.range!.start, locale, venue.timezone)}–
              {formatTime(block.range!.end, locale, venue.timezone)}
              {block.reason ? ` · ${block.reason}` : ''}
            </p>
          </div>
          <ActionForm
            action={deleteBlock}
            submitLabel={t.delete}
            savedLabel={t.saved}
            errors={messages.errors}
            variant="outline"
          >
            <Hidden name="id" value={block.id} />
          </ActionForm>
        </Panel>
      ))}
      <Panel className="border-dashed">
        <h2 className="mb-3 text-lg">{t.add}</h2>
        <ActionForm
          action={saveBlock}
          submitLabel={t.add}
          savedLabel={t.saved}
          errors={messages.errors}
          resetOnSuccess
        >
          <SelectField
            label={t.fields.court}
            name="resourceId"
            options={courts.map((c) => ({ value: c.id, label: courtName.get(c.id) ?? c.name_en }))}
          />
          <TextField label={t.fields.date} name="date" type="date" defaultValue={today} />
          <TextField label={t.fields.start} name="startTime" type="time" defaultValue="10:00" />
          <TextField label={t.fields.end} name="endTime" type="time" defaultValue="12:00" />
          <TextField label={t.fields.reason} name="reason" required={false} className="min-w-48" />
        </ActionForm>
      </Panel>
    </AdminSection>
  );
}
