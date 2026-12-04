import { BOOKING_MODES } from '@arena/shared';
import type { Metadata } from 'next';
import { ActionForm } from '@/components/admin/action-form';
import {
  AdminSection,
  CheckboxField,
  Hidden,
  Panel,
  SelectField,
  TextField,
} from '@/components/admin/fields';
import { listSports, type Sport } from '@/lib/catalogue';
import { getI18n } from '@/lib/i18n';
import { saveSport } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.nav.sports };
}

export default async function SportsPage() {
  const { messages } = await getI18n();
  const t = messages.admin;
  const sports = await listSports();

  const fieldsFor = (sport?: Sport) => (
    <>
      <TextField label={t.fields.slug} name="slug" defaultValue={sport?.slug} className="w-36" />
      <TextField label={t.fields.nameEn} name="nameEn" defaultValue={sport?.name_en} />
      <TextField label={t.fields.nameHi} name="nameHi" defaultValue={sport?.name_hi} lang="hi" />
      <TextField
        label={t.fields.slotMinutes}
        name="slotMinutes"
        type="number"
        min={15}
        max={240}
        defaultValue={sport?.slot_minutes ?? 60}
        className="w-36"
      />
      <TextField
        label={t.fields.sortOrder}
        name="sortOrder"
        type="number"
        min={0}
        defaultValue={sport?.sort_order ?? 0}
        className="w-20"
      />
      <SelectField
        label={t.fields.bookingMode}
        name="bookingMode"
        defaultValue={sport?.booking_mode ?? 'exclusive'}
        options={BOOKING_MODES.map((m) => ({ value: m, label: t.bookingModes[m] }))}
      />
      <CheckboxField label={t.active} name="isActive" defaultChecked={sport?.is_active ?? true} />
    </>
  );

  return (
    <AdminSection title={t.nav.sports} hint={t.hints.sports}>
      {sports.map((sport) => (
        <Panel key={sport.id}>
          <ActionForm
            action={saveSport}
            submitLabel={t.save}
            savedLabel={t.saved}
            errors={messages.errors}
          >
            <Hidden name="id" value={sport.id} />
            {fieldsFor(sport)}
          </ActionForm>
        </Panel>
      ))}
      <Panel className="border-dashed">
        <h2 className="mb-3 text-lg">{t.add}</h2>
        <ActionForm
          action={saveSport}
          submitLabel={t.add}
          savedLabel={t.saved}
          errors={messages.errors}
          resetOnSuccess
        >
          {fieldsFor()}
        </ActionForm>
      </Panel>
    </AdminSection>
  );
}
