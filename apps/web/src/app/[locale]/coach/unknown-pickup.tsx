'use client';

import { formatMessage, type ErrorCode, type Messages } from '@arena/shared';
import { useState, useTransition, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { confirmUnknownPickup, requestUnknownPickup } from '@/lib/academy-actions';

/** README §7.7.5: an unlisted adult collects the child only with a code sent to the parent. */
export function UnknownPickup({
  attendanceId,
  messages,
}: {
  attendanceId: string;
  messages: { coach: Messages['coach']; errors: Messages['errors'] };
}) {
  const t = messages.coach;
  const [request, setRequest] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<ErrorCode | null>(null);
  const [pending, startAction] = useTransition();

  function onRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get('name') ?? '');
    setError(null);
    startAction(async () => {
      const result = await requestUnknownPickup({
        attendanceId,
        name,
        phone: String(form.get('phone') ?? ''),
      });
      if (result.status === 'ok') setRequest({ id: result.requestId, name: name.trim() });
      else setError(result.error);
    });
  }

  function onConfirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!request) return;
    const code = String(new FormData(event.currentTarget).get('code') ?? '');
    setError(null);
    startAction(async () => {
      const result = await confirmUnknownPickup({ requestId: request.id, code });
      if (result.status === 'error') {
        setError(result.error);
        if (result.error === 'pickup_code_expired') setRequest(null);
      }
    });
  }

  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium">{t.pickupOther}</summary>
      <div className="mt-2 grid gap-2">
        {request ? (
          <form onSubmit={onConfirm} className="flex flex-wrap items-end gap-2">
            <p className="basis-full text-sm">
              {formatMessage(t.codeSent, { name: request.name })}
            </p>
            <label className="grid gap-1 text-xs font-medium text-muted-foreground">
              {t.pickupCode}
              <Input
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                className="w-32"
              />
            </label>
            <Button type="submit" disabled={pending}>
              {t.confirmPickup}
            </Button>
          </form>
        ) : (
          <form onSubmit={onRequest} className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-xs font-medium text-muted-foreground">
              {t.personName}
              <Input name="name" required minLength={2} maxLength={80} />
            </label>
            <label className="grid gap-1 text-xs font-medium text-muted-foreground">
              {t.personPhone}
              <Input name="phone" inputMode="tel" required />
            </label>
            <Button type="submit" variant="outline" disabled={pending}>
              {t.sendCode}
            </Button>
          </form>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive-text">
            {messages.errors[error]}
          </p>
        )}
      </div>
    </details>
  );
}
