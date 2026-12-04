import { LOCALE_TAGS, paiseToRupeesInput, weekdayName } from '@arena/shared';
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
import { listCourts, listPricingRules, listSports, type PricingRuleRow } from '@/lib/catalogue';
import { hhmm } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { deletePricingRule, savePricingRule } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.nav.pricing };
}

export default async function PricingPage() {
  const { locale, messages } = await getI18n();
  const t = messages.admin;
  const [sports, courts, rules] = await Promise.all([
    listSports(),
    listCourts(),
    listPricingRules(),
  ]);
  const name = (row: { name_en: string; name_hi: string }) =>
    locale === 'hi' ? row.name_hi : row.name_en;
  const sportName = new Map(sports.map((s) => [s.id, name(s)]));

  const sportOptions = [
    { value: '', label: t.anySport },
    ...sports.map((s) => ({ value: s.id, label: name(s) })),
  ];
  const courtOptions = [
    { value: '', label: t.anyCourt },
    ...courts.map((c) => ({
      value: c.id,
      label: `${sportName.get(c.sport_id) ?? ''} · ${name(c)}`,
    })),
  ];
  const dayOptions = [
    { value: '', label: t.anyDay },
    ...[1, 2, 3, 4, 5, 6, 0].map((d) => ({
      value: String(d),
      label: weekdayName(d, LOCALE_TAGS[locale]),
    })),
  ];
  const daypartOptions = [
    { value: 'offpeak', label: t.dayparts.offpeak },
    { value: 'peak', label: t.dayparts.peak },
  ];

  const fieldsFor = (rule?: PricingRuleRow) => (
    <>
      <SelectField
        label={t.fields.sport}
        name="sportId"
        defaultValue={rule ? rule.sport_id : sports[0]?.id}
        options={sportOptions}
      />
      <SelectField
        label={t.fields.court}
        name="resourceId"
        defaultValue={rule?.resource_id}
        options={courtOptions}
      />
      <SelectField
        label={t.fields.day}
        name="dayOfWeek"
        defaultValue={rule?.day_of_week}
        options={dayOptions}
      />
      <TextField
        label={t.fields.start}
        name="startTime"
        type="time"
        defaultValue={rule ? hhmm(rule.start_time) : '06:00'}
      />
      <TextField
        label={t.fields.end}
        name="endTime"
        type="time"
        defaultValue={rule ? hhmm(rule.end_time) : '22:00'}
      />
      <SelectField
        label={t.fields.daypart}
        name="daypart"
        defaultValue={rule?.daypart ?? 'offpeak'}
        options={daypartOptions}
      />
      <TextField
        label={t.fields.price}
        name="pricePaise"
        inputMode="decimal"
        defaultValue={rule ? paiseToRupeesInput(rule.price_paise) : ''}
        className="w-28"
      />
      <TextField
        label={t.fields.validFrom}
        name="validFrom"
        type="date"
        required={false}
        defaultValue={rule?.valid_from}
      />
      <TextField
        label={t.fields.validTo}
        name="validTo"
        type="date"
        required={false}
        defaultValue={rule?.valid_to}
      />
      <CheckboxField label={t.active} name="isActive" defaultChecked={rule?.is_active ?? true} />
    </>
  );

  return (
    <AdminSection title={t.nav.pricing} hint={t.hints.pricing}>
      {rules.length === 0 && <p className="text-muted-foreground">{t.none}</p>}
      {rules.map((rule) => (
        <Panel key={rule.id} className="grid gap-2">
          <ActionForm
            action={savePricingRule}
            submitLabel={t.save}
            savedLabel={t.saved}
            errors={messages.errors}
          >
            <Hidden name="id" value={rule.id} />
            {fieldsFor(rule)}
          </ActionForm>
          <ActionForm
            action={deletePricingRule}
            submitLabel={t.delete}
            savedLabel={t.saved}
            errors={messages.errors}
            variant="outline"
          >
            <Hidden name="id" value={rule.id} />
          </ActionForm>
        </Panel>
      ))}
      <Panel className="border-dashed">
        <h2 className="mb-3 text-lg">{t.add}</h2>
        <ActionForm
          action={savePricingRule}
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
