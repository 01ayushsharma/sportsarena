'use client';

import {
  combineSlots,
  formatMessage,
  formatPaise,
  type AvailabilitySlot,
  type ErrorCode,
  type Locale,
  type Messages,
} from '@arena/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { holdSlots } from '@/lib/booking-actions';
import { formatTime } from '@/lib/format';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

type Selection = { resourceId: string; starts: string[] };

const STATUS_STYLE = {
  free: 'border-border bg-background hover:border-primary',
  held: 'border-transparent bg-muted text-muted-foreground',
  booked: 'border-transparent bg-muted text-muted-foreground line-through',
  blocked:
    'border-transparent bg-[repeating-linear-gradient(45deg,var(--muted),var(--muted)_6px,var(--border)_6px,var(--border)_12px)] text-muted-foreground',
} as const;

export function SlotPicker({
  locale,
  date,
  timeZone,
  slots,
  courts,
  isSignedIn,
  loginHref,
  messages,
}: {
  locale: Locale;
  date: string;
  timeZone: string;
  slots: AvailabilitySlot[];
  courts: { id: string; name: string }[];
  isSignedIn: boolean;
  loginHref: string;
  messages: { book: Messages['book']; errors: Messages['errors'] };
}) {
  const t = messages.book;
  const router = useRouter();
  const [selection, setSelection] = useState<Selection | null>(null);
  const [error, setError] = useState<ErrorCode | null>(null);
  const [pending, startTransition] = useTransition();

  // Live updates: any hold/booking/block on this day bumps slot_events (no customer data).
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`slots:${date}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'slot_events', filter: `day=eq.${date}` },
        () => router.refresh(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [date, router]);

  const times = [...new Set(slots.map((s) => s.starts_at))];
  const byKey = new Map(slots.map((s) => [`${s.resource_id}|${s.starts_at}`, s]));
  const combined = selection ? combineSlots(slots, selection.resourceId, selection.starts) : null;
  const courtName = courts.find((c) => c.id === selection?.resourceId)?.name ?? '';

  function toggle(slot: AvailabilitySlot) {
    setError(null);
    setSelection((current) => {
      if (!current || current.resourceId !== slot.resource_id) {
        return { resourceId: slot.resource_id, starts: [slot.starts_at] };
      }
      const starts = current.starts.includes(slot.starts_at)
        ? current.starts.filter((s) => s !== slot.starts_at)
        : [...current.starts, slot.starts_at];
      return starts.length ? { ...current, starts } : null;
    });
  }

  function onContinue() {
    if (!combined) return;
    startTransition(async () => {
      const result = await holdSlots({
        locale,
        resourceId: combined.resourceId,
        startsAt: combined.startsAt,
        endsAt: combined.endsAt,
      });
      setError(result.error);
      if (result.error === 'slot_unavailable') {
        setSelection(null);
        router.refresh();
      }
    });
  }

  return (
    <div className="grid gap-4 pb-28">
      <ul className="flex flex-wrap gap-3 text-xs text-muted-foreground" aria-label={t.live}>
        {(['free', 'held', 'booked', 'blocked'] as const).map((status) => (
          <li key={status} className="flex items-center gap-1">
            <span className={cn('inline-block size-3 rounded border', STATUS_STYLE[status])} />
            {t[status]}
          </li>
        ))}
        <li className="flex items-center gap-1">
          <span className="rounded bg-primary px-1 font-semibold text-cta">{t.peak}</span>
        </li>
      </ul>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-muted">
              <th
                scope="col"
                className="sticky left-0 w-16 bg-muted px-2 py-2 text-left font-medium"
              />
              {courts.map((court) => (
                <th key={court.id} scope="col" className="min-w-28 px-2 py-2 text-left font-medium">
                  {court.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {times.map((startsAt) => (
              <tr key={startsAt} className="border-t">
                <th
                  scope="row"
                  className="sticky left-0 bg-background px-2 py-1 text-left font-normal tabular-nums text-muted-foreground"
                >
                  {formatTime(new Date(startsAt), locale, timeZone)}
                </th>
                {courts.map((court) => {
                  const slot = byKey.get(`${court.id}|${startsAt}`);
                  if (!slot) return <td key={court.id} />;
                  const selected =
                    selection?.resourceId === court.id && selection.starts.includes(startsAt);
                  const label = `${court.name} ${formatTime(new Date(startsAt), locale, timeZone)}`;
                  return (
                    <td key={court.id} className="p-1">
                      <button
                        type="button"
                        disabled={!slot.bookable}
                        aria-pressed={selected}
                        aria-label={`${label}, ${slot.bookable ? t.free : t[slot.status]}`}
                        onClick={() => toggle(slot)}
                        className={cn(
                          'flex min-h-11 w-full flex-col items-start justify-center rounded-md border px-2 text-left transition-colors disabled:cursor-not-allowed',
                          selected
                            ? 'border-primary bg-primary text-primary-foreground'
                            : STATUS_STYLE[slot.bookable ? 'free' : slot.status],
                        )}
                      >
                        <span className="flex items-center gap-1 tabular-nums">
                          {slot.price_paise !== null && slot.status === 'free'
                            ? formatPaise(slot.price_paise, locale)
                            : t[slot.status]}
                          {slot.daypart === 'peak' && slot.status === 'free' && (
                            <span className="rounded bg-primary px-1 text-[10px] font-semibold text-cta">
                              {t.peak}
                            </span>
                          )}
                        </span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selection && (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t bg-background/95 p-4 shadow-lg backdrop-blur">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
            <div aria-live="polite" className="text-sm">
              {combined ? (
                <>
                  <p>
                    {formatMessage(t.selected, {
                      count: combined.count,
                      court: courtName,
                      time: `${formatTime(new Date(combined.startsAt), locale, timeZone)}–${formatTime(new Date(combined.endsAt), locale, timeZone)}`,
                    })}
                  </p>
                  <p className="font-semibold">
                    {t.total}: {formatPaise(combined.pricePaise, locale)}
                  </p>
                </>
              ) : (
                <p className="text-destructive-text">{t.contiguousOnly}</p>
              )}
              {error && (
                <p role="alert" className="text-destructive-text">
                  {messages.errors[error]}
                </p>
              )}
            </div>
            {isSignedIn ? (
              <Button size="lg" disabled={!combined || pending} onClick={onContinue}>
                {pending ? t.holding : t.continue}
              </Button>
            ) : (
              <Button asChild size="lg">
                <Link href={loginHref}>{t.loginToBook}</Link>
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
