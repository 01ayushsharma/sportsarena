import { getMessages, isLocale, LOCALE_TAGS, LOCALES } from '@arena/shared';
import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { SiteFooter } from '@/components/site-footer';
import '@fontsource-variable/inter';
import '@fontsource-variable/montserrat';
// unicode-range means this only downloads on pages that contain Hindi text.
import '@fontsource-variable/noto-sans-devanagari';
import '../globals.css';

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: LayoutProps<'/[locale]'>): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return {
    title: { default: 'Sports Arena', template: '%s · Sports Arena' },
    description: getMessages(locale).meta.description,
    alternates: {
      languages: Object.fromEntries(LOCALES.map((l) => [LOCALE_TAGS[l], `/${l}`])),
    },
  };
}

export const viewport: Viewport = {
  themeColor: '#0b1f3a',
};

export default async function RootLayout({ children, params }: LayoutProps<'/[locale]'>) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  return (
    <html lang={LOCALE_TAGS[locale]} className="h-full antialiased">
      <body className="min-h-full flex flex-col font-sans">
        {children}
        <SiteFooter locale={locale} messages={getMessages(locale)} />
      </body>
    </html>
  );
}
