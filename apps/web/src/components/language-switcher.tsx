'use client';

import type { Locale } from '@arena/shared';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { localizedPath, splitLocale } from '@/lib/routes';
import { cn } from '@/lib/utils';

type Props = {
  targetLocale: Locale;
  targetName: string;
  label: string;
  className?: string;
};

/** Links to the same page in the other language; the proxy remembers the choice. */
export function LanguageSwitcher(props: Props) {
  const { path } = splitLocale(usePathname());
  return <LanguageLink {...props} path={path} />;
}

/** Static variant (no pathname): used as the Suspense fallback on dynamic routes. */
export function LanguageLink({
  targetLocale,
  targetName,
  label,
  className,
  path,
}: Props & { path: string }) {
  return (
    <Link
      href={localizedPath(targetLocale, path)}
      hrefLang={targetLocale}
      lang={targetLocale}
      aria-label={`${label}: ${targetName}`}
      className={cn(
        'shrink-0 rounded-md px-2 py-2 text-sm font-semibold underline-offset-4 hover:underline',
        className,
      )}
    >
      {targetName}
    </Link>
  );
}
