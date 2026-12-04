'use client';

import {
  formatMessage,
  formatPaise,
  type ErrorCode,
  type Locale,
  type Messages,
  type SessionSlot,
} from '@arena/shared';
import Link from 'next/link';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { holdSessionSeats } from '@/lib/booking-actions';
import { formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Capacity sports (pool): pick a session and number of people, confirm the declaration. */
export function SessionPicker({
  locale,
  timeZone,
  sessions,
  isSignedIn,
  loginHref,
  messages,
}: {
  locale: Locale;
  timeZone: string;
  sessions: SessionSlot[];
  isSignedIn: boolean;
  loginHref: string;
  messages: { book: Messages['book']; errors: Messages['errors'] };
}) {
  const t = messages.book;
  const [selected, setSelected] = useState<string | null>(null);
  const [seats, setSeats] = useState(1);
  const [declared, setDeclared] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);
  const [pending, startTransition] = useTransition();
  const session = sessions.find((s) => s.session_id === selected);

  function onContinue() {
    if (!session) return;
    setError(null);
    startTransition(async () => {
      const result = await holdSessionSeats({
        locale,
        sessionId: session.session_id,
        seats,
        declaration: declared,
      });
      setError(result.error);
    });
  }

  if (sessions.length === 0) return <p className="text-muted-foreground">{t.closed}</p>;

  return (
    <div className="grid gap-4 pb-8">
      <h2 className="text-lg">{t.sessionsTitle}</h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {sessions.map((s) => (
          <li key={s.session_id}>
            <button
              type="button"
              disabled={!s.bookable}
              aria-pressed={selected === s.session_id}
              onClick={() => {
                setSelected(s.session_id);
                setSeats(1);
              }}
              className={cn(
                'grid w-full gap-1 rounded-lg border p-3 text-left disabled:cursor-not-allowed disabled:opacity-60',
                selected === s.session_id
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'hover:border-primary',
              )}
            >
              <span className="font-semibold tabular-nums">
                {formatTime(new Date(s.starts_at), locale, timeZone)}–
                {formatTime(new Date(s.ends_at), locale, timeZone)}
              </span>
              <span className="text-sm">{t.audiences[s.audience]}</span>
              <span className="text-sm">
                {s.price_paise !== null &&
                  formatMessage(t.perPerson, { amount: formatPaise(s.price_paise, locale) })}{' '}
                ·{' '}
                {s.seats_left > 0
                  ? formatMessage(t.spotsLeft, { count: s.seats_left })
                  : t.sessionFull}
              </span>
            </button>
          </li>
        ))}
      </ul>

      {session && (
        <div className="grid gap-3 rounded-lg border p-4">
          <label className="flex items-center gap-3 text-sm font-medium">
            {t.people}
            <select
              value={seats}
              onChange={(e) => setSeats(Number(e.target.value))}
              className="h-11 rounded-md border px-3"
            >
              {Array.from({ length: Math.min(session.seats_left, 10) }, (_, i) => i + 1).map(
                (n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ),
              )}
            </select>
          </label>
          <p className="font-semibold">
            {t.total}: {formatPaise((session.price_paise ?? 0) * seats, locale)}
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={declared}
              onChange={(e) => setDeclared(e.target.checked)}
              className="mt-1 size-4 accent-primary"
            />
            {t.declaration}
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive-text">
              {messages.errors[error]}
            </p>
          )}
          {isSignedIn ? (
            <Button size="lg" disabled={!declared || pending} onClick={onContinue}>
              {pending ? t.holding : t.continue}
            </Button>
          ) : (
            <Button asChild size="lg">
              <Link href={loginHref}>{t.loginToBook}</Link>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
