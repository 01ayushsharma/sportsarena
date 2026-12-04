'use client';

import { formatMessage, type ErrorCode, type Messages } from '@arena/shared';
import { useRouter } from 'next/navigation';
import {
  startTransition,
  useActionState,
  useEffect,
  useState,
  useTransition,
  type FormEvent,
} from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { IDLE } from '@/lib/action-state';
import { applyCoupon, cancelBooking, payWithWallet } from '@/lib/booking-actions';
import { payWithRazorpay } from '@/lib/razorpay-checkout';

type CheckoutMessages = { checkout: Messages['checkout']; errors: Messages['errors'] };

export function HoldCountdown({
  expiresAt,
  template,
  expiredLabel,
}: {
  expiresAt: string;
  template: string;
  expiredLabel: string;
}) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  const remaining = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000));

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (remaining === 0) router.refresh();
  }, [remaining, router]);

  const time = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
  return (
    <p className="text-sm font-medium text-muted-foreground" role="timer" aria-live="off">
      {remaining > 0 ? formatMessage(template, { time }) : expiredLabel}
    </p>
  );
}

export function CouponForm({
  bookingId,
  hasCoupon,
  messages,
}: {
  bookingId: string;
  hasCoupon: boolean;
  messages: CheckoutMessages;
}) {
  const t = messages.checkout;
  const [state, dispatch, pending] = useActionState(applyCoupon, IDLE);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    if (submitter?.name === 'remove') data.set('remove', '1');
    startTransition(() => dispatch(data));
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-2">
      <input type="hidden" name="bookingId" value={bookingId} />
      <label htmlFor="coupon" className="text-sm font-medium">
        {t.coupon}
      </label>
      <div className="flex gap-2">
        <Input id="coupon" name="code" autoComplete="off" className="uppercase" maxLength={30} />
        <Button type="submit" variant="outline" disabled={pending}>
          {t.apply}
        </Button>
        {hasCoupon && (
          <Button type="submit" name="remove" variant="ghost" disabled={pending}>
            {t.remove}
          </Button>
        )}
      </div>
      {state.status === 'error' && (
        <p role="alert" className="text-sm text-destructive-text">
          {messages.errors[state.error]}
        </p>
      )}
    </form>
  );
}

export function CheckoutActions({
  bookingId,
  amountLabel,
  isFree,
  canUseWallet,
  prefillPhone,
  prefillName,
  messages,
}: {
  bookingId: string;
  amountLabel: string;
  isFree: boolean;
  canUseWallet: boolean;
  prefillPhone: string | null;
  prefillName: string | null;
  messages: CheckoutMessages;
}) {
  const t = messages.checkout;
  const router = useRouter();
  const [error, setError] = useState<ErrorCode | null>(null);
  const [awaitingWebhook, setAwaitingWebhook] = useState(false);
  const [pending, startAction] = useTransition();

  // Only the Razorpay webhook confirms online payments; poll until the page shows the result.
  useEffect(() => {
    if (!awaitingWebhook) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [awaitingWebhook, router]);

  function payFromWallet() {
    setError(null);
    startAction(async () => {
      const result = await payWithWallet(bookingId);
      if (result.status === 'error') setError(result.error);
    });
  }

  function payOnline() {
    setError(null);
    startAction(async () => {
      const failure = await payWithRazorpay(
        { bookingId },
        { phone: prefillPhone, name: prefillName },
        () => setAwaitingWebhook(true),
      );
      if (failure) setError(failure);
    });
  }

  if (awaitingWebhook) {
    return (
      <p role="status" className="rounded-md bg-muted p-3 text-sm">
        <span className="block font-semibold">{t.paying}</span>
        {t.paymentPending}
      </p>
    );
  }

  // Fully covered by included membership hours: confirm without any payment.
  if (isFree) {
    return (
      <div className="grid gap-2">
        <Button size="lg" disabled={pending} onClick={payFromWallet}>
          {t.confirmIncluded}
        </Button>
        {error && (
          <p role="alert" className="text-sm text-destructive-text">
            {messages.errors[error]}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-2">
      <Button size="lg" disabled={pending} onClick={payOnline}>
        {formatMessage(t.payOnline, { amount: amountLabel })}
      </Button>
      {canUseWallet && (
        <Button size="lg" variant="primary" disabled={pending} onClick={payFromWallet}>
          {formatMessage(t.payWallet, { amount: amountLabel })}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive-text">
          {messages.errors[error]}
        </p>
      )}
    </div>
  );
}

export function ReleaseHoldButton({
  bookingId,
  label,
  bookHref,
}: {
  bookingId: string;
  label: string;
  bookHref: string;
}) {
  const router = useRouter();
  const [pending, startAction] = useTransition();
  return (
    <Button
      variant="link"
      disabled={pending}
      onClick={() =>
        startAction(async () => {
          await cancelBooking(bookingId);
          router.push(bookHref);
        })
      }
    >
      {label}
    </Button>
  );
}
