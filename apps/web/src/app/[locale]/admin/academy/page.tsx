import {
  BATCH_LEVELS,
  LOCALE_TAGS,
  formatMessage,
  paiseToRupeesInput,
  weekdayName,
} from '@arena/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ActionForm } from '@/components/admin/action-form';
import {
  AdminSection,
  CheckboxField,
  Hidden,
  Panel,
  SelectField,
  TextField,
} from '@/components/admin/fields';
import { listBatches, listSchedules, type BatchRow } from '@/lib/academy';
import { getVenue, listCourts, listSports } from '@/lib/catalogue';
import { formatDate, formatTime } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { localizedPath } from '@/lib/routes';
import { createClient } from '@/lib/supabase/server';
import {
  deleteSchedule,
  reviewIncident,
  saveBatch,
  saveSchedule,
  saveSchool,
  setCoachVerification,
} from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.nav.academy };
}

async function loadAdminData() {
  const supabase = await createClient();
  const [coachRoles, schools, verifications, incidents] = await Promise.all([
    supabase.from('user_roles').select('user_id').eq('role', 'coach'),
    supabase.from('schools').select('*').order('name'),
    supabase.from('coach_verifications').select('*').order('created_at'),
    supabase
      .from('incident_log')
      .select('*')
      .is('reviewed_at', null)
      .order('created_at', { ascending: false }),
  ]);
  const coachIds = (coachRoles.data ?? []).map((r) => r.user_id);
  const profiles = coachIds.length
    ? ((await supabase.from('profiles').select('id, full_name, phone').in('id', coachIds)).data ??
      [])
    : [];
  return {
    coaches: profiles,
    schools: schools.data ?? [],
    verifications: verifications.data ?? [],
    incidents: incidents.data ?? [],
  };
}

export default async function AcademyAdminPage() {
  const { locale, messages } = await getI18n();
  const t = messages.admin;
  const a = t.academy;
  const [batches, schedules, sports, courts, data, venue] = await Promise.all([
    listBatches(),
    listSchedules(),
    listSports(),
    listCourts(),
    loadAdminData(),
    getVenue(),
  ]);
  const name = (row: { name_en: string; name_hi: string }) =>
    locale === 'hi' ? row.name_hi : row.name_en;
  const coachName = new Map(data.coaches.map((c) => [c.id, c.full_name ?? c.phone ?? c.id]));
  const form = { savedLabel: t.saved, errors: messages.errors };
  const days = Array.from({ length: 7 }, (_, d) => ({
    value: String(d),
    label: weekdayName(d, LOCALE_TAGS[locale]),
  }));

  const batchFields = (b?: BatchRow) => (
    <>
      <SelectField
        label={t.fields.sport}
        name="sportId"
        defaultValue={b?.sport_id}
        options={sports.map((s) => ({ value: s.id, label: name(s) }))}
      />
      <TextField label={t.fields.nameEn} name="nameEn" defaultValue={b?.name_en} />
      <TextField label={t.fields.nameHi} name="nameHi" defaultValue={b?.name_hi} lang="hi" />
      <TextField
        label={a.ageMin}
        name="ageMin"
        type="number"
        min={3}
        max={25}
        defaultValue={b?.age_min ?? 8}
        className="w-20"
      />
      <TextField
        label={a.ageMax}
        name="ageMax"
        type="number"
        min={3}
        max={25}
        defaultValue={b?.age_max ?? 12}
        className="w-20"
      />
      <SelectField
        label={a.level}
        name="level"
        defaultValue={b?.level ?? 'beginner'}
        options={BATCH_LEVELS.map((l) => ({ value: l, label: messages.academy.levels[l] }))}
      />
      <SelectField
        label={a.coach}
        name="coachId"
        defaultValue={b?.coach_id ?? ''}
        options={[
          { value: '', label: a.noCoach },
          ...data.coaches.map((c) => ({ value: c.id, label: coachName.get(c.id)! })),
        ]}
      />
      <TextField
        label={t.fields.capacity}
        name="capacity"
        type="number"
        min={1}
        max={100}
        defaultValue={b?.capacity ?? 12}
        className="w-20"
      />
      <TextField
        label={a.monthlyFee}
        name="monthlyFee"
        inputMode="decimal"
        defaultValue={b ? paiseToRupeesInput(b.monthly_fee_paise) : ''}
        className="w-28"
      />
      <CheckboxField label={a.girlsOnly} name="girlsOnly" defaultChecked={b?.girls_only ?? false} />
      <CheckboxField
        label={a.femaleStaffConfirmed}
        name="femaleStaffConfirmed"
        defaultChecked={b?.female_staff_confirmed ?? false}
      />
      <CheckboxField label={t.active} name="isActive" defaultChecked={b?.is_active ?? true} />
    </>
  );

  return (
    <AdminSection title={t.nav.academy} hint={t.hints.academy}>
      <h2 className="text-lg">{a.batches}</h2>
      {batches.map((b) => (
        <Panel key={b.id} className="grid gap-3">
          <ActionForm action={saveBatch} submitLabel={t.save} {...form}>
            <Hidden name="id" value={b.id} />
            {batchFields(b)}
          </ActionForm>
          <h3 className="text-sm font-semibold">{a.schedule}</h3>
          {schedules
            .filter((s) => s.batch_id === b.id)
            .map((s) => (
              <ActionForm
                key={s.id}
                action={deleteSchedule}
                submitLabel={t.delete}
                variant="outline"
                {...form}
              >
                <Hidden name="id" value={s.id} />
                <span className="text-sm">
                  {weekdayName(s.day_of_week, LOCALE_TAGS[locale])} {s.start_time.slice(0, 5)}–
                  {s.end_time.slice(0, 5)} ·{' '}
                  {name(courts.find((c) => c.id === s.resource_id) ?? { name_en: '', name_hi: '' })}
                </span>
              </ActionForm>
            ))}
          <ActionForm action={saveSchedule} submitLabel={t.add} resetOnSuccess {...form}>
            <Hidden name="batchId" value={b.id} />
            <SelectField
              label={t.fields.court}
              name="resourceId"
              options={courts
                .filter((c) => c.sport_id === b.sport_id)
                .map((c) => ({ value: c.id, label: name(c) }))}
            />
            <SelectField label={t.fields.day} name="dayOfWeek" options={days} />
            <TextField label={t.fields.start} name="startTime" type="time" defaultValue="17:00" />
            <TextField label={t.fields.end} name="endTime" type="time" defaultValue="19:00" />
          </ActionForm>
        </Panel>
      ))}
      <Panel className="border-dashed">
        <h3 className="mb-3">{t.add}</h3>
        <ActionForm action={saveBatch} submitLabel={t.add} resetOnSuccess {...form}>
          {batchFields()}
        </ActionForm>
      </Panel>

      <h2 className="text-lg">{a.coaches}</h2>
      {data.verifications.map((v) => {
        const yes = (x: unknown) => (x ? a.yes : a.no);
        const refs = Array.isArray(v.references) ? v.references.length : 0;
        return (
          <Panel key={v.id} className="grid gap-2">
            <p className="font-semibold">
              {coachName.get(v.coach_id) ?? v.coach_id} · {a.verificationStatus[v.status]}
            </p>
            <p className="text-sm text-muted-foreground">
              {formatMessage(a.documents, {
                id: yes(v.id_proof_url),
                address: yes(v.address_proof_url),
                police: yes(v.police_verification_url),
                refs: refs,
                conduct: yes(v.code_of_conduct_signed_at),
              })}
            </p>
            <div className="flex flex-wrap gap-3">
              <ActionForm action={setCoachVerification} submitLabel={a.approve} {...form}>
                <Hidden name="id" value={v.id} />
                <Hidden name="status" value="approved" />
                <TextField
                  label={a.expires}
                  name="expiresAt"
                  type="date"
                  required={false}
                  defaultValue={v.expires_at}
                />
              </ActionForm>
              <ActionForm
                action={setCoachVerification}
                submitLabel={a.reject}
                variant="outline"
                {...form}
              >
                <Hidden name="id" value={v.id} />
                <Hidden name="status" value="rejected" />
                <Hidden name="expiresAt" value="" />
              </ActionForm>
            </div>
          </Panel>
        );
      })}

      <h2 className="text-lg">{a.schools}</h2>
      {[...data.schools, null].map((s) => (
        <Panel key={s?.id ?? 'new'} className={s ? undefined : 'border-dashed'}>
          <ActionForm
            action={saveSchool}
            submitLabel={s ? t.save : t.add}
            resetOnSuccess={!s}
            {...form}
          >
            {s && <Hidden name="id" value={s.id} />}
            <TextField label={a.schoolName} name="name" defaultValue={s?.name} />
            <TextField label={a.schoolCode} name="code" defaultValue={s?.code} className="w-32" />
            <TextField
              label={a.discountPercent}
              name="discountPercent"
              type="number"
              min={0}
              max={100}
              defaultValue={s?.discount_percent ?? 10}
              className="w-24"
            />
            <CheckboxField label={t.active} name="isActive" defaultChecked={s?.is_active ?? true} />
          </ActionForm>
          {s && (
            <Link
              href={localizedPath(locale, `/admin/academy/schools/${s.id}`)}
              className="mt-2 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              {a.schoolStatement}
            </Link>
          )}
        </Panel>
      ))}

      <h2 className="text-lg">{a.incidents}</h2>
      {data.incidents.length === 0 && <p className="text-muted-foreground">{a.noIncidents}</p>}
      {data.incidents.map((i) => (
        <Panel key={i.id}>
          <ActionForm
            action={reviewIncident}
            submitLabel={a.markReviewed}
            variant="outline"
            {...form}
          >
            <Hidden name="id" value={i.id} />
            <span className="text-sm">
              <strong>{messages.coach.severities[i.severity]}</strong> ·{' '}
              {formatDate(new Date(i.created_at), locale, venue.timezone)}{' '}
              {formatTime(new Date(i.created_at), locale, venue.timezone)} · {i.description}
            </span>
          </ActionForm>
        </Panel>
      ))}
    </AdminSection>
  );
}
