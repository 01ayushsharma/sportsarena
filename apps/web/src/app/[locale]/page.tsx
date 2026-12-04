import Link from 'next/link';
import { LocaleToggle } from '@/components/locale-toggle';
import { Logo } from '@/components/logo';
import { Button } from '@/components/ui/button';
import { getI18n } from '@/lib/i18n';
import { localizedPath } from '@/lib/routes';

export default async function HomePage() {
  const { locale, messages } = await getI18n();
  const t = messages.home;

  return (
    <main className="flex flex-1 flex-col bg-primary text-primary-foreground">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between gap-2 px-4 pt-8 sm:px-6">
        <Logo tone="light" />
        <LocaleToggle locale={locale} className="text-primary-foreground" />
      </header>
      <section className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-6 px-6 py-16">
        <p className="text-sm font-semibold uppercase tracking-wide text-cta">
          {messages.common.city}
        </p>
        <h1 className="text-4xl sm:text-5xl">{t.title}</h1>
        <p className="max-w-prose text-lg text-primary-foreground/80">{t.subtitle}</p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button asChild size="lg">
            <Link href={localizedPath(locale, '/book')}>{t.ctaBook}</Link>
          </Button>
          <Button
            asChild
            size="lg"
            variant="outline"
            className="border-primary-foreground/30 bg-transparent text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
          >
            <Link href={localizedPath(locale, '/account')}>{t.ctaAccount}</Link>
          </Button>
        </div>
        <nav aria-label={messages.nav.book} className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {(
            [
              ['membership', '/membership'],
              ['academy', '/academy'],
              ['gallery', '/gallery'],
              ['contact', '/contact'],
            ] as const
          ).map(([key, path]) => (
            <Link
              key={key}
              href={localizedPath(locale, path)}
              className="text-primary-foreground/80 underline underline-offset-4 hover:text-primary-foreground"
            >
              {key === 'membership' || key === 'academy' ? messages.nav[key] : messages.footer[key]}
            </Link>
          ))}
        </nav>
      </section>
    </main>
  );
}
