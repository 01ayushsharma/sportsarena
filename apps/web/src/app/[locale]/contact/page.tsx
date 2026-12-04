import type { Locale } from '@arena/shared';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SiteHeader } from '@/components/site-header';
import { getVenue } from '@/lib/catalogue';
import { getI18n } from '@/lib/i18n';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.contact.metaTitle };
}

export default async function ContactPage() {
  const { locale, messages } = await getI18n();
  return (
    <div className="flex flex-1 flex-col">
      <SiteHeader locale={locale} messages={messages} />
      <main className="mx-auto grid w-full max-w-prose gap-6 px-4 py-8">
        <h1 className="text-3xl">{messages.contact.title}</h1>
        <Suspense fallback={<div className="h-48 animate-pulse rounded-xl bg-muted" />}>
          <ContactDetails locale={locale} />
        </Suspense>
      </main>
    </div>
  );
}

/** Venue details are edited in admin settings; nothing here is hard-coded. */
async function ContactDetails({ locale }: { locale: Locale }) {
  const { messages } = await getI18n();
  const t = messages.contact;
  const venue = await getVenue();
  const address = locale === 'hi' ? (venue.address_hi ?? venue.address_en) : venue.address_en;
  const hasAny = address || venue.phone || venue.whatsapp || venue.email || venue.maps_url;
  if (!hasAny) return <p className="text-muted-foreground">{t.notSet}</p>;

  const link = 'font-medium text-primary underline-offset-4 hover:underline';
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{venue.name}</p>
      {address && <p className="whitespace-pre-line">{address}</p>}
      {venue.maps_url && (
        <a href={venue.maps_url} target="_blank" rel="noopener noreferrer" className={link}>
          {t.map}
        </a>
      )}
      <dl className="grid gap-4">
        {venue.phone && (
          <div>
            <dt className="text-sm text-muted-foreground">{t.phone}</dt>
            <dd>
              <a href={`tel:${venue.phone}`} className={link}>
                {venue.phone}
              </a>
            </dd>
          </div>
        )}
        {venue.whatsapp && (
          <div>
            <dt className="text-sm text-muted-foreground">{t.whatsapp}</dt>
            <dd>
              <a
                href={`https://wa.me/${venue.whatsapp.replace(/^\+/, '')}`}
                target="_blank"
                rel="noopener noreferrer"
                className={link}
              >
                {venue.whatsapp}
              </a>
            </dd>
          </div>
        )}
        {venue.email && (
          <div>
            <dt className="text-sm text-muted-foreground">{t.email}</dt>
            <dd>
              <a href={`mailto:${venue.email}`} className={link}>
                {venue.email}
              </a>
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}
