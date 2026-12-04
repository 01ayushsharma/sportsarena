'use client';

import { rupeesToPaise, type ErrorCode, type Messages } from '@arena/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { payWithRazorpay } from '@/lib/razorpay-checkout';

/** Part-payment of an academy invoice through Razorpay; the webhook records it. */
export function PayFeeOnline({
  invoiceId,
  outstandingRupees,
  prefill,
  messages,
}: {
  invoiceId: string;
  outstandingRupees: string;
  prefill: { phone: string | null; name: string | null };
  messages: {
    academy: Messages['academy'];
    checkout: Messages['checkout'];
    errors: Messages['errors'];
  };
}) {
  const router = useRouter();
  const [amount, setAmount] = useState(outstandingRupees);
  const [error, setError] = useState<ErrorCode | null>(null);
  const [awaitingWebhook, setAwaitingWebhook] = useState(false);
  const [pending, startAction] = useTransition();

  useEffect(() => {
    if (!awaitingWebhook) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [awaitingWebhook, router]);

  function pay() {
    const amountPaise = rupeesToPaise(amount);
    if (!amountPaise) {
      setError('invalid_amount');
      return;
    }
    setError(null);
    startAction(async () => {
      const failure = await payWithRazorpay({ feeInvoiceId: invoiceId, amountPaise }, prefill, () =>
        setAwaitingWebhook(true),
      );
      if (failure) setError(failure);
    });
  }

  if (awaitingWebhook) {
    return (
      <p role="status" className="text-sm">
        {messages.checkout.paymentPending}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-xs font-medium text-muted-foreground">
        {messages.academy.amount}
        <Input
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          inputMode="decimal"
          className="w-28"
        />
      </label>
      <Button size="sm" disabled={pending} onClick={pay}>
        {messages.academy.payOnline}
      </Button>
      {error && (
        <span role="alert" className="text-sm text-destructive-text">
          {messages.errors[error]}
        </span>
      )}
    </div>
  );
}
