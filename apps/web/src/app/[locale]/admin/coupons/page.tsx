import { formatMessage, paiseToRupeesInput, toLocalDateTime } from '@arena/shared';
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
import { listCoupons, type CouponRow } from '@/lib/admin';
import { getVenue } from '@/lib/catalogue';
import { getI18n } from '@/lib/i18n';
import { saveCoupon } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.nav.coupons };
}

/** README §7.5 coupon rules; the DB validates eligibility and usage at checkout. */
export default async function CouponsPage() {
  const { messages } = await getI18n();
  const t = messages.admin;
  const c = t.coupons;
  const [coupons, venue] = await Promise.all([listCoupons(), getVenue()]);
  const localDate = (iso: string | null, endExclusive = false) => {
    if (!iso) return '';
    const instant = new Date(iso);
    // valid_to is stored as the start of the next day; show the last valid day.
    if (endExclusive) instant.setTime(instant.getTime() - 1);
    return toLocalDateTime(instant, venue.timezone).date;
  };

  const fieldsFor = (coupon?: CouponRow) => (
    <>
      <TextField label={c.code} name="code" defaultValue={coupon?.code} className="w-36" />
      <SelectField
        label={c.type}
        name="type"
        defaultValue={coupon?.type ?? 'percent'}
        options={(['percent', 'flat'] as const).map((v) => ({ value: v, label: c.types[v] }))}
      />
      <TextField
        label={c.value}
        name="value"
        inputMode="decimal"
        defaultValue={
          coupon ? (coupon.type === 'flat' ? paiseToRupeesInput(coupon.value) : coupon.value) : ''
        }
        className="w-24"
      />
      <TextField
        label={c.maxDiscount}
        name="maxDiscount"
        inputMode="decimal"
        required={false}
        defaultValue={
          coupon?.max_discount_paise ? paiseToRupeesInput(coupon.max_discount_paise) : ''
        }
        className="w-28"
      />
      <TextField
        label={c.minAmount}
        name="minAmount"
        inputMode="decimal"
        required={false}
        defaultValue={coupon?.min_amount_paise ? paiseToRupeesInput(coupon.min_amount_paise) : ''}
        className="w-28"
      />
      <TextField
        label={c.validFrom}
        name="validFrom"
        type="date"
        required={false}
        defaultValue={localDate(coupon?.valid_from ?? null)}
      />
      <TextField
        label={c.validTo}
        name="validTo"
        type="date"
        required={false}
        defaultValue={localDate(coupon?.valid_to ?? null, true)}
      />
      <TextField
        label={c.limitTotal}
        name="limitTotal"
        type="number"
        min={1}
        required={false}
        defaultValue={coupon?.usage_limit_total}
        className="w-24"
      />
      <TextField
        label={c.limitPerUser}
        name="limitPerUser"
        type="number"
        min={1}
        required={false}
        defaultValue={coupon ? coupon.usage_limit_per_user : 1}
        className="w-24"
      />
      <SelectField
        label={c.audience}
        name="audience"
        defaultValue={coupon?.audience ?? 'all'}
        options={(['all', 'new', 'member'] as const).map((v) => ({
          value: v,
          label: c.audiences[v],
        }))}
      />
      <CheckboxField label={c.stackable} name="stackable" defaultChecked={coupon?.stackable} />
      <CheckboxField label={t.active} name="isActive" defaultChecked={coupon?.is_active ?? true} />
    </>
  );

  return (
    <AdminSection title={t.nav.coupons}>
      {coupons.map((coupon) => (
        <Panel key={coupon.id} className="grid gap-2">
          <p className="text-xs text-muted-foreground">
            {formatMessage(c.used, { count: coupon.uses })}
          </p>
          <ActionForm
            action={saveCoupon}
            submitLabel={t.save}
            savedLabel={t.saved}
            errors={messages.errors}
          >
            <Hidden name="id" value={coupon.id} />
            {fieldsFor(coupon)}
          </ActionForm>
        </Panel>
      ))}
      <Panel className="border-dashed">
        <h2 className="mb-3 text-lg">{t.add}</h2>
        <ActionForm
          action={saveCoupon}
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
