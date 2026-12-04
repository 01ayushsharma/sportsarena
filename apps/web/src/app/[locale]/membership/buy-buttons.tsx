'use client';

import { formatMessage, type ErrorCode, type Messages } from '@arena/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { buyMembershipWithWallet, startMembershipPurchase } from '@/lib/membership-actions';
import { payWithRazorpay } from '@/lib/razorpay-checkout';

export function BuyPlanButtons({
  planId,
  amountLabel,
  canUseWallet,
  prefill,
  messages,
}: {
  planId: string;
  amountLabel: string;
  canUseWallet: boolean;
  prefill: { phone: string | null; name: string | null };
  messages: {
    membership: Messages['membership'];
    checkout: Messages['checkout'];
    errors: Messages['errors'];
  };
}) {
  const t = messages.membership;
  const router = useRouter();
  const [error, setError] = useState<ErrorCode | null>(null);
  const [awaitingWebhook, setAwaitingWebhook] = useState(false);
  const [pending, startAction] = useTransition();

  // The webhook activates the membership; refresh until the page shows it.
  useEffect(() => {
    if (!awaitingWebhook) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [awaitingWebhook, router]);

  function buy(method: 'online' | 'wallet') {
    setError(null);
    startAction(async () => {
      const started = await startMembershipPurchase(planId);
      if (started.status === 'error') {
        setError(started.error);
        return;
      }
      if (method === 'wallet') {
        const result = await buyMembershipWithWallet(started.membershipId);
        if (result.status === 'error') setError(result.error);
        return;
      }
      const failure = await payWithRazorpay({ membershipId: started.membershipId }, prefill, () =>
        setAwaitingWebhook(true),
      );
      if (failure) setError(failure);
    });
  }

  if (awaitingWebhook) {
    return (
      <p role="status" className="rounded-md bg-muted p-3 text-sm">
        <span className="block font-semibold">{messages.checkout.paying}</span>
        {messages.checkout.paymentPending}
      </p>
    );
  }

  return (
    <div className="grid gap-2">
      <Button disabled={pending} onClick={() => buy('online')}>
        {formatMessage(t.buyOnline, { amount: amountLabel })}
      </Button>
      {canUseWallet && (
        <Button variant="primary" disabled={pending} onClick={() => buy('wallet')}>
          {formatMessage(t.buyWallet, { amount: amountLabel })}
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
