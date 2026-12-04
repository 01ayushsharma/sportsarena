import { BENEFIT_TYPES, paiseToRupeesInput, parseBenefit } from '@arena/shared';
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
import { getI18n } from '@/lib/i18n';
import { listSports } from '@/lib/catalogue';
import { listPlans, type PlanRow } from '@/lib/membership';
import { savePlan } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.nav.plans };
}

function benefitValue(plan: PlanRow): number {
  const benefit = parseBenefit(plan.benefit_type, plan.benefit_config);
  if (!benefit) return 0;
  if (benefit.type === 'included_hours') return benefit.hours;
  if (benefit.type === 'percent_discount') return benefit.percent;
  return benefit.peakPercent;
}

function overagePaise(plan: PlanRow): number {
  const benefit = parseBenefit(plan.benefit_type, plan.benefit_config);
  return benefit?.type === 'included_hours' ? benefit.overagePricePaise : 0;
}

export default async function PlansPage() {
  const { locale, messages } = await getI18n();
  const t = messages.admin;
  const [plans, sports] = await Promise.all([listPlans(), listSports()]);
  // Pool sessions are priced per seat and never discounted, so only court/table sports are offered.
  const coverable = sports.filter((s) => s.booking_mode === 'exclusive');

  const sportsFor = (plan?: PlanRow) => (
    <fieldset className="flex basis-full flex-wrap items-center gap-x-4 gap-y-1">
      <legend className="text-sm font-medium">{t.fields.planSports}</legend>
      <CheckboxField
        label={t.fields.allSports}
        name="allSports"
        defaultChecked={plan ? plan.sports === null : false}
      />
      {coverable.map((s) => (
        <label key={s.id} className="flex h-9 items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="sportIds"
            value={s.id}
            defaultChecked={plan?.sports?.includes(s.id) ?? false}
            className="size-4 accent-primary"
          />
          {locale === 'hi' ? s.name_hi : s.name_en}
        </label>
      ))}
    </fieldset>
  );

  const fieldsFor = (plan?: PlanRow) => (
    <>
      <TextField label={t.fields.slug} name="code" defaultValue={plan?.code} className="w-32" />
      <TextField label={t.fields.nameEn} name="nameEn" defaultValue={plan?.name_en} />
      <TextField label={t.fields.nameHi} name="nameHi" defaultValue={plan?.name_hi} lang="hi" />
      <TextField
        label={t.fields.durationDays}
        name="durationDays"
        type="number"
        min={1}
        max={730}
        defaultValue={plan?.duration_days ?? 30}
        className="w-28"
      />
      <TextField
        label={t.fields.price}
        name="price"
        inputMode="decimal"
        defaultValue={plan ? paiseToRupeesInput(plan.price_paise) : ''}
        className="w-28"
      />
      <SelectField
        label={t.fields.benefitType}
        name="benefitType"
        defaultValue={plan?.benefit_type ?? 'included_hours'}
        options={BENEFIT_TYPES.map((b) => ({ value: b, label: t.benefitTypes[b] }))}
      />
      <TextField
        label={t.fields.benefitValue}
        name="benefitValue"
        type="number"
        min={0}
        max={1000}
        defaultValue={plan ? benefitValue(plan) : 8}
        className="w-28"
      />
      <TextField
        label={t.fields.overagePrice}
        name="overagePrice"
        inputMode="decimal"
        required={false}
        defaultValue={plan ? paiseToRupeesInput(overagePaise(plan)) : '270'}
        className="w-32"
      />
      <TextField
        label={t.fields.maxFreezeDays}
        name="maxFreezeDays"
        type="number"
        min={0}
        max={365}
        defaultValue={plan?.max_freeze_days ?? 0}
        className="w-28"
      />
      <TextField
        label={t.fields.sortOrder}
        name="sortOrder"
        type="number"
        min={0}
        defaultValue={plan?.sort_order ?? 0}
        className="w-20"
      />
      <CheckboxField
        label={t.fields.allowsRecurring}
        name="allowsRecurring"
        defaultChecked={plan?.allows_recurring ?? false}
      />
      <CheckboxField label={t.active} name="isActive" defaultChecked={plan?.is_active ?? true} />
      {sportsFor(plan)}
    </>
  );

  return (
    <AdminSection title={t.nav.plans} hint={t.hints.plans}>
      {plans.map((plan) => (
        <Panel key={plan.id}>
          <ActionForm
            action={savePlan}
            submitLabel={t.save}
            savedLabel={t.saved}
            errors={messages.errors}
          >
            <Hidden name="id" value={plan.id} />
            {fieldsFor(plan)}
          </ActionForm>
        </Panel>
      ))}
      <Panel className="border-dashed">
        <h2 className="mb-3 text-lg">{t.add}</h2>
        <ActionForm
          action={savePlan}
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
