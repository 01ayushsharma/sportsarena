import { formatMessage, LOCALES, type Locale } from '@arena/shared';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { SiteHeader } from '@/components/site-header';
import { isLegalDoc, LEGAL_DOCS, LEGAL_UPDATED, legalText, type LegalDoc } from '@/content/legal';
import { getSettingInt } from '@/lib/booking';
import { formatDayLabel } from '@/lib/format';
import { getI18n } from '@/lib/i18n';

export function generateStaticParams() {
  return LOCALES.flatMap((locale) => LEGAL_DOCS.map((doc) => ({ locale, doc })));
}

export async function generateMetadata({
  params,
}: PageProps<'/[locale]/legal/[doc]'>): Promise<Metadata> {
  const { locale } = await getI18n();
  const { doc } = await params;
  return isLegalDoc(doc) ? { title: legalText(locale, doc).title } : {};
}

export default async function LegalPage({ params }: PageProps<'/[locale]/legal/[doc]'>) {
  const { locale, messages } = await getI18n();
  const { doc } = await params;
  if (!isLegalDoc(doc)) notFound();
  const text = legalText(locale, doc);

  return (
    <div className="flex flex-1 flex-col">
      <SiteHeader locale={locale} messages={messages} />
      <main className="mx-auto grid w-full max-w-prose gap-6 px-4 py-8">
        <h1 className="text-3xl">{text.title}</h1>
        <p className="rounded-md bg-muted px-3 py-2 text-sm">{messages.footer.legalDraft}</p>
        <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
          <LegalBody locale={locale} doc={doc} />
        </Suspense>
        <p className="text-sm text-muted-foreground">
          {formatMessage(messages.footer.updated, { date: formatDayLabel(LEGAL_UPDATED, locale) })}
        </p>
      </main>
    </div>
  );
}

/** Numbers come from app_settings so the policy always matches what the system enforces. */
async function LegalBody({ locale, doc }: { locale: Locale; doc: LegalDoc }) {
  const [cancelHours, holdMinutes, noShowThreshold, noShowWindowDays, noShowRestrictDays] =
    await Promise.all([
      getSettingInt('cancellation.free_before_hours'),
      getSettingInt('booking.hold_minutes'),
      getSettingInt('no_show.restrict_threshold'),
      getSettingInt('no_show.window_days'),
      getSettingInt('no_show.restrict_days'),
    ]);
  const values = {
    cancelHours,
    holdMinutes,
    noShowThreshold,
    noShowWindowDays,
    noShowRestrictDays,
  };
  return (
    <div className="grid gap-6">
      {legalText(locale, doc).sections.map((section) => (
        <section key={section.heading} className="grid gap-2">
          <h2 className="text-xl">{section.heading}</h2>
          {section.body.map((paragraph) => (
            <p key={paragraph} className="leading-relaxed">
              {formatMessage(paragraph, values)}
            </p>
          ))}
        </section>
      ))}
    </div>
  );
}
