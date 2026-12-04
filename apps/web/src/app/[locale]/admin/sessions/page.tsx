import {
  LOCALE_TAGS,
  SESSION_AUDIENCES,
  formatMessage,
  formatTstzRange,
  parseTstzRange,
  weekdayName,
} from '@arena/shared';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import { ActionForm } from '@/components/admin/action-form';
import { AdminSection, Hidden, Panel, SelectField, TextField } from '@/components/admin/fields';
import { getVenue, listCourts, listSports } from '@/lib/catalogue';
import { formatDate, formatTime } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { createClient } from '@/lib/supabase/server';
import {
  cancelSession,
  deleteSessionSchedule,
  saveSessionSchedule,
  updateSession,
} from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.nav.sessions };
}

export default async function SessionsAdminPage() {
  await connection();
  const { locale, messages } = await getI18n();
  const t = messages.admin;
  const s = t.sessions;
  const [venue, sports, courts] = await Promise.all([getVenue(), listSports(), listCourts()]);
  const capacitySports = new Set(
    sports.filter((x) => x.booking_mode === 'capacity').map((x) => x.id),
  );
  const pools = courts.filter((c) => capacitySports.has(c.sport_id));
  const name = (row: { name_en: string; name_hi: string }) =>
    locale === 'hi' ? row.name_hi : row.name_en;
  const form = { savedLabel: t.saved, errors: messages.errors };

  if (pools.length === 0) {
    return (
      <AdminSection title={t.nav.sessions} hint={s.hint}>
        <p className="text-muted-foreground">{s.none}</p>
      </AdminSection>
    );
  }

  const supabase = await createClient();
  const now = new Date();
  const week = formatTstzRange({ start: now, end: new Date(now.getTime() + 7 * 86_400_000) });
  const poolIds = pools.map((p) => p.id);
  const [schedules, sessions, seats] = await Promise.all([
    supabase
      .from('session_schedule')
      .select('*')
      .in('resource_id', poolIds)
      .order('day_of_week')
      .order('start_time'),
    supabase
      .from('sessions')
      .select('*')
      .in('resource_id', poolIds)
      .overlaps('time_range', week)
      .order('time_range'),
    supabase
      .from('bookings')
      .select('session_id, seats')
      .in('resource_id', poolIds)
      .overlaps('time_range', week)
      .in('status', ['confirmed', 'checked_in', 'completed']),
  ]);
  const sold = new Map<string, number>();
  for (const b of seats.data ?? []) {
    if (b.session_id) sold.set(b.session_id, (sold.get(b.session_id) ?? 0) + b.seats);
  }
  const days = Array.from({ length: 7 }, (_, d) => ({
    value: String(d),
    label: weekdayName(d, LOCALE_TAGS[locale]),
  }));
  const audiences = SESSION_AUDIENCES.map((a) => ({ value: a, label: messages.book.audiences[a] }));

  return (
    <AdminSection title={t.nav.sessions} hint={s.hint}>
      {pools.map((pool) => (
        <Panel key={pool.id} className="grid gap-3">
          <h2 className="text-lg">
            {name(pool)} · {s.schedule}
          </h2>
          {(schedules.data ?? [])
            .filter((x) => x.resource_id === pool.id)
            .map((x) => (
              <ActionForm
                key={x.id}
                action={deleteSessionSchedule}
                submitLabel={t.delete}
                variant="outline"
                {...form}
              >
                <Hidden name="id" value={x.id} />
                <span className="text-sm">
                  {weekdayName(x.day_of_week, LOCALE_TAGS[locale])} {x.start_time.slice(0, 5)}–
                  {x.end_time.slice(0, 5)} · {messages.book.audiences[x.audience]} · {x.capacity} ·{' '}
                  {x.lifeguard_name ?? '—'}
                </span>
              </ActionForm>
            ))}
          <ActionForm action={saveSessionSchedule} submitLabel={t.add} resetOnSuccess {...form}>
            <Hidden name="resourceId" value={pool.id} />
            <SelectField label={t.fields.day} name="dayOfWeek" options={days} />
            <TextField label={t.fields.start} name="startTime" type="time" defaultValue="07:00" />
            <TextField label={t.fields.end} name="endTime" type="time" defaultValue="07:45" />
            <TextField
              label={t.fields.capacity}
              name="capacity"
              type="number"
              min={1}
              max={500}
              defaultValue={20}
              className="w-24"
            />
            <SelectField label={t.fields.audience} name="audience" options={audiences} />
            <TextField label={t.fields.lifeguard} name="lifeguardName" required={false} />
          </ActionForm>

          <h3 className="font-semibold">{s.upcoming}</h3>
          {(sessions.data ?? [])
            .filter((x) => x.resource_id === pool.id)
            .map((x) => {
              const range = parseTstzRange(x.time_range);
              return (
                <div key={x.id} className="flex flex-wrap items-end gap-3 border-t pt-2 text-sm">
                  <span className="min-w-56">
                    {range &&
                      `${formatDate(range.start, locale, venue.timezone)} ${formatTime(range.start, locale, venue.timezone)}`}{' '}
                    · {messages.book.audiences[x.audience]} ·{' '}
                    {x.is_cancelled
                      ? s.cancelled
                      : formatMessage(s.sold, { sold: sold.get(x.id) ?? 0, capacity: x.capacity })}
                  </span>
                  {!x.is_cancelled && (
                    <>
                      <ActionForm
                        action={updateSession}
                        submitLabel={t.save}
                        variant="outline"
                        {...form}
                      >
                        <Hidden name="id" value={x.id} />
                        <TextField
                          label={t.fields.lifeguard}
                          name="lifeguardName"
                          required={false}
                          defaultValue={x.lifeguard_name}
                        />
                      </ActionForm>
                      <ActionForm
                        action={cancelSession}
                        submitLabel={s.cancel}
                        variant="outline"
                        {...form}
                      >
                        <Hidden name="id" value={x.id} />
                      </ActionForm>
                    </>
                  )}
                </div>
              );
            })}
        </Panel>
      ))}
    </AdminSection>
  );
}
