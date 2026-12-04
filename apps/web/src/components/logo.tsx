import Image from 'next/image';
import { cn } from '@/lib/utils';

/** Icon + wordmark. Text is live (Montserrat) so it stays crisp and accessible. */
export function Logo({
  tone = 'dark',
  className,
}: {
  tone?: 'dark' | 'light';
  className?: string;
}) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-3', className)}>
      <Image src="/logo-icon.svg" alt="" width={40} height={40} unoptimized priority />
      <span
        className={cn(
          'flex flex-col font-heading text-base font-extrabold uppercase leading-none tracking-wide',
          tone === 'dark' ? 'text-primary' : 'text-primary-foreground',
        )}
      >
        <span>Sports</span>
        <span>Arena</span>
      </span>
    </span>
  );
}
