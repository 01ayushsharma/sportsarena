'use client';

import {
  formatMessage,
  formatPaise,
  type ErrorCode,
  type Locale,
  type Messages,
} from '@arena/shared';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { cancelBooking } from '@/lib/booking-actions';

export function CancelBookingButton({
  bookingId,
  confirmText,
  labels,
  locale,
  errors,
}: {
  bookingId: string;
  confirmText: string;
  labels: { cancel: string; cancelling: string; cancelled: string; refunded: string };
  locale: Locale;
  errors: Messages['errors'];
}) {
  const [pending, startAction] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<ErrorCode | null>(null);

  function onCancel() {
    if (!window.confirm(confirmText)) return;
    setError(null);
    startAction(async () => {
      const result = await cancelBooking(bookingId);
      if (result.status === 'error') {
        setError(result.error);
        return;
      }
      setMessage(
        result.refundPaise > 0
          ? formatMessage(labels.refunded, { amount: formatPaise(result.refundPaise, locale) })
          : labels.cancelled,
      );
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {!message && (
        <Button size="sm" variant="outline" disabled={pending} onClick={onCancel}>
          {pending ? labels.cancelling : labels.cancel}
        </Button>
      )}
      <span aria-live="polite" className="text-sm">
        {message}
        {error && (
          <span role="alert" className="text-destructive-text">
            {errors[error]}
          </span>
        )}
      </span>
    </div>
  );
}
