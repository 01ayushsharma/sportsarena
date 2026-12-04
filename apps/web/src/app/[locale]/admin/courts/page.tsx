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
import { listCourts, listSports, type Court } from '@/lib/catalogue';
import { getI18n } from '@/lib/i18n';
import { saveCourt } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.nav.courts };
}

export default async function CourtsPage() {
  const { locale, messages } = await getI18n();
  const t = messages.admin;
  const [sports, courts] = await Promise.all([listSports(), listCourts()]);
  const sportOptions = sports.map((s) => ({
    value: s.id,
    label: locale === 'hi' ? s.name_hi : s.name_en,
  }));

  const fieldsFor = (court?: Court) => (
    <>
      <SelectField
        label={t.fields.sport}
        name="sportId"
        defaultValue={court?.sport_id ?? sports[0]?.id}
        options={sportOptions}
      />
      <TextField label={t.fields.nameEn} name="nameEn" defaultValue={court?.name_en} />
      <TextField label={t.fields.nameHi} name="nameHi" defaultValue={court?.name_hi} lang="hi" />
      <TextField
        label={t.fields.capacity}
        name="capacity"
        type="number"
        min={1}
        max={500}
        defaultValue={court?.capacity ?? 1}
        className="w-24"
      />
      <TextField
        label={t.fields.sortOrder}
        name="sortOrder"
        type="number"
        min={0}
        defaultValue={court?.sort_order ?? 0}
        className="w-20"
      />
      <CheckboxField label={t.active} name="isActive" defaultChecked={court?.is_active ?? true} />
    </>
  );

  return (
    <AdminSection title={t.nav.courts} hint={t.hints.courts}>
      {courts.length === 0 && <p className="text-muted-foreground">{t.none}</p>}
      {courts.map((court) => (
        <Panel key={court.id}>
          <ActionForm
            action={saveCourt}
            submitLabel={t.save}
            savedLabel={t.saved}
            errors={messages.errors}
          >
            <Hidden name="id" value={court.id} />
            {fieldsFor(court)}
          </ActionForm>
        </Panel>
      ))}
      {sports.length > 0 && (
        <Panel className="border-dashed">
          <h2 className="mb-3 text-lg">{t.add}</h2>
          <ActionForm
            action={saveCourt}
            submitLabel={t.add}
            savedLabel={t.saved}
            errors={messages.errors}
            resetOnSuccess
          >
            {fieldsFor()}
          </ActionForm>
        </Panel>
      )}
    </AdminSection>
  );
}
