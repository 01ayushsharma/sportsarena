import { APP_SETTING_RULES, isAppSettingKey } from '@arena/shared';
import type { Metadata } from 'next';
import { ActionForm } from '@/components/admin/action-form';
import { AdminSection, CheckboxField, Hidden, Panel, TextField } from '@/components/admin/fields';
import { getVenue, listSettings } from '@/lib/catalogue';
import { getI18n } from '@/lib/i18n';
import { saveSetting, saveVenueContact } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.admin.nav.settings };
}

export default async function SettingsPage() {
  const { messages } = await getI18n();
  const t = messages.admin;
  const [all, venue] = await Promise.all([listSettings(), getVenue()]);
  const settings = all.filter((s) => isAppSettingKey(s.key));
  const v = t.venue;
  const phoneInput = (e164: string | null) => e164?.replace(/^\+91/, '') ?? '';

  return (
    <AdminSection title={t.nav.settings} hint={t.hints.settings}>
      <Panel className="grid gap-3">
        <h2 className="text-lg">{v.title}</h2>
        <ActionForm
          action={saveVenueContact}
          submitLabel={t.save}
          savedLabel={t.saved}
          errors={messages.errors}
        >
          <TextField
            label={v.addressEn}
            name="addressEn"
            required={false}
            defaultValue={venue.address_en}
            className="w-full sm:w-96"
          />
          <TextField
            label={v.addressHi}
            name="addressHi"
            required={false}
            defaultValue={venue.address_hi}
            lang="hi"
            className="w-full sm:w-96"
          />
          <TextField
            label={v.phone}
            name="phone"
            required={false}
            defaultValue={phoneInput(venue.phone)}
            inputMode="numeric"
          />
          <TextField
            label={v.whatsapp}
            name="whatsapp"
            required={false}
            defaultValue={phoneInput(venue.whatsapp)}
            inputMode="numeric"
          />
          <TextField label={v.email} name="email" required={false} defaultValue={venue.email} />
          <TextField
            label={v.mapsUrl}
            name="mapsUrl"
            required={false}
            defaultValue={venue.maps_url}
            className="w-full sm:w-96"
          />
        </ActionForm>
      </Panel>
      <Panel className="grid gap-3">
        {settings.map(({ key, value }) => {
          if (!isAppSettingKey(key)) return null;
          const rule = APP_SETTING_RULES[key];
          return (
            <ActionForm
              key={key}
              action={saveSetting}
              submitLabel={t.save}
              savedLabel={t.saved}
              errors={messages.errors}
              className="border-b pb-3 last:border-b-0"
            >
              <Hidden name="key" value={key} />
              {rule.kind === 'boolean' ? (
                <CheckboxField
                  label={t.settingLabels[key]}
                  name="value"
                  defaultChecked={value === true}
                />
              ) : (
                <TextField
                  label={t.settingLabels[key]}
                  name="value"
                  type="number"
                  min={rule.min}
                  max={rule.max}
                  defaultValue={typeof value === 'number' ? value : ''}
                  className="w-72"
                />
              )}
            </ActionForm>
          );
        })}
      </Panel>
    </AdminSection>
  );
}
