import type { Locale, Messages } from '@arena/shared';
import Link from 'next/link';
import { localizedPath } from '@/lib/routes';

const LINKS = [
  ['gallery', '/gallery'],
  ['contact', '/contact'],
  ['terms', '/legal/terms'],
  ['privacy', '/legal/privacy'],
  ['refund', '/legal/refund'],
] as const;

/** Static footer with the public and legal pages (README §14). Never reads the session. */
export function SiteFooter({ locale, messages }: { locale: Locale; messages: Messages }) {
  return (
    <footer className="border-t bg-muted/40 print:hidden">
      <nav
        aria-label={messages.footer.contact}
        className="mx-auto flex max-w-5xl flex-wrap gap-x-4 gap-y-2 px-4 py-4 text-sm"
      >
        {LINKS.map(([key, path]) => (
          <Link
            key={key}
            href={localizedPath(locale, path)}
            className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            {messages.footer[key]}
          </Link>
        ))}
        <span className="ml-auto text-muted-foreground">
          © Sports Arena, {messages.common.city}
        </span>
      </nav>
    </footer>
  );
}
