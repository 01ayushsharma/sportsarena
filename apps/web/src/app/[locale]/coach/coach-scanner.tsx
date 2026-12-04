'use client';

import { formatMessage, type ErrorCode, type Messages } from '@arena/shared';
import { useState, useTransition } from 'react';
import { scanChild } from '@/lib/academy-actions';
import { QrScanner } from '../staff/checkin-panel';

export function CoachScanner({
  messages,
}: {
  messages: { coach: Messages['coach']; staff: Messages['staff']; errors: Messages['errors'] };
}) {
  const [result, setResult] = useState<
    { ok: true; name: string } | { ok: false; error: ErrorCode } | null
  >(null);
  const [, startAction] = useTransition();

  function onScan(token: string) {
    startAction(async () => {
      const outcome = await scanChild(token);
      setResult(
        outcome.status === 'ok'
          ? { ok: true, name: outcome.childName }
          : { ok: false, error: outcome.error },
      );
    });
  }

  return (
    <div className="grid gap-3">
      <QrScanner
        onScan={onScan}
        labels={{
          scan: messages.coach.scanChild,
          stop: messages.staff.stopScan,
          unsupported: messages.staff.scanUnsupported,
        }}
      />
      {result && (
        <p
          role="status"
          className={
            result.ok
              ? 'rounded-lg bg-cta p-3 font-bold text-cta-foreground'
              : 'rounded-lg bg-destructive-text p-3 font-bold text-white'
          }
        >
          {result.ok
            ? formatMessage(messages.coach.scanned, { name: result.name })
            : messages.errors[result.error]}
        </p>
      )}
    </div>
  );
}
