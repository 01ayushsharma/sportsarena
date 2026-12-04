'use client';

import {
  formatPaise,
  paiseToRupeesInput,
  toIndianE164,
  type ErrorCode,
  type Locale,
  type Messages,
} from '@arena/shared';
import { useState, useTransition, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { collectFee, findDues } from '@/lib/academy-actions';

type Due = {
  invoice_id: string;
  child_name: string;
  batch_en: string;
  batch_hi: string;
  amount_paise: number;
  paid_paise: number;
};

export function CollectFeeForm({
  locale,
  messages,
}: {
  locale: Locale;
  messages: { staff: Messages['staff']; academy: Messages['academy']; errors: Messages['errors'] };
}) {
  const t = messages.staff;
  const [phone, setPhone] = useState('');
  const [dues, setDues] = useState<Due[] | null>(null);
  const [error, setError] = useState<ErrorCode | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startAction] = useTransition();
  // One key per collection; replaced only after it succeeds, so a retried press is recorded once.
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const e164 = toIndianE164(phone);
    if (!e164) {
      setError('invalid_phone');
      return;
    }
    setError(null);
    setNotice(null);
    startAction(async () => {
      const result = await findDues(e164);
      if (result.status === 'error') setError(result.error);
      else setDues(result.rows);
    });
  }

  function collect(event: FormEvent<HTMLFormElement>, due: Due) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startAction(async () => {
      const result = await collectFee({
        invoiceId: due.invoice_id,
        amount: String(form.get('amount') ?? ''),
        method: String(form.get('method') ?? 'cash'),
        idempotencyKey,
      });
      if (result.status === 'error') {
        setError(result.error);
        return;
      }
      setIdempotencyKey(crypto.randomUUID());
      setNotice(t.collected);
      const refreshed = await findDues(toIndianE164(phone)!);
      if (refreshed.status === 'ok') setDues(refreshed.rows);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.collectFee}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        <form onSubmit={search} className="flex gap-2">
          <Input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder={t.parentPhone}
            aria-label={t.parentPhone}
            inputMode="tel"
          />
          <Button type="submit" variant="primary" disabled={pending}>
            {t.find}
          </Button>
        </form>
        {dues?.length === 0 && <p className="text-sm text-muted-foreground">{t.noDues}</p>}
        {dues?.map((due) => (
          <form
            key={due.invoice_id}
            onSubmit={(e) => collect(e, due)}
            className="grid gap-2 rounded-md border p-3 text-sm"
          >
            <p>
              <strong>{due.child_name}</strong> · {locale === 'hi' ? due.batch_hi : due.batch_en} ·{' '}
              {formatPaise(due.amount_paise - due.paid_paise, locale)}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                name="amount"
                defaultValue={paiseToRupeesInput(due.amount_paise - due.paid_paise)}
                inputMode="decimal"
                aria-label={messages.academy.amount}
                className="w-28"
              />
              <select name="method" defaultValue="cash" className="h-9 rounded-md border px-2">
                <option value="cash">{t.methods.cash}</option>
                <option value="upi_counter">{t.methods.upi_counter}</option>
              </select>
              <Button type="submit" size="sm" disabled={pending}>
                {t.collect}
              </Button>
            </div>
          </form>
        ))}
        <p aria-live="polite" className="text-sm">
          {error && (
            <span role="alert" className="text-destructive-text">
              {messages.errors[error]}
            </span>
          )}
          {notice}
        </p>
      </CardContent>
    </Card>
  );
}
