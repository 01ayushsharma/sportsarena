import { LOCALE_TAGS, weekdayName } from '@arena/shared';
import type { Metadata } from 'next';
import { ActionForm } from '@/components/admin/action-form';
import { AdminSection, CheckboxField, Hidden, Panel, TextField } from '@/components/admin/fields';
import { listOperatingHours, listSports } from '@/lib/catalogue';
import { hhmm } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { saveHours } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.nav.hours };
}

const DAYS = [1, 2, 3, 4, 5, 6, 0];

export default async function HoursPage() {
  const { locale, messages } = await getI18n();
  const t = messages.admin;
  const [sports, hours] = await Promise.all([listSports(), listOperatingHours()]);

  return (
    <AdminSection title={t.nav.hours} hint={t.hints.hours}>
      {sports.length === 0 && <p className="text-muted-foreground">{t.none}</p>}
      {sports.map((sport) => (
        <Panel key={sport.id} className="grid gap-3">
          <h2 className="text-lg">{locale === 'hi' ? sport.name_hi : sport.name_en}</h2>
          {DAYS.map((day) => {
            const row = hours.find((h) => h.sport_id === sport.id && h.day_of_week === day);
            return (
              <ActionForm
                key={day}
                action={saveHours}
                submitLabel={t.save}
                savedLabel={t.saved}
                errors={messages.errors}
                className="border-b pb-3 last:border-b-0"
              >
                <Hidden name="sportId" value={sport.id} />
                <Hidden name="dayOfWeek" value={day} />
                <span className="w-28 self-center font-medium">
                  {weekdayName(day, LOCALE_TAGS[locale])}
                </span>
                <CheckboxField label={t.fields.open} name="open" defaultChecked={Boolean(row)} />
                <TextField
                  label={t.fields.opens}
                  name="openTime"
                  type="time"
                  defaultValue={row ? hhmm(row.open_time) : '06:00'}
                />
                <TextField
                  label={t.fields.closes}
                  name="closeTime"
                  type="time"
                  defaultValue={row ? hhmm(row.close_time) : '22:00'}
                />
              </ActionForm>
            );
          })}
        </Panel>
      ))}
    </AdminSection>
  );
}
