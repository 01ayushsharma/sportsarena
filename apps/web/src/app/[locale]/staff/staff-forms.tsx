'use client';

import type { Locale, Messages } from '@arena/shared';
import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  closeCashSession,
  createWalkIn,
  openCashSession,
  sellMembership,
  sellPoolSeats,
  type StaffActionState,
} from './actions';

type StaffMessages = { staff: Messages['staff']; errors: Messages['errors'] };
type Action = (state: StaffActionState, form: FormData) => Promise<StaffActionState>;

const control =
  'h-11 w-full rounded-md border border-input bg-background px-3 text-base outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1 text-sm font-medium">
      {label}
      {children}
    </label>
  );
}

function StaffForm({
  action,
  locale,
  submitLabel,
  errors,
  onDone,
  children,
}: {
  action: Action;
  locale: Locale;
  submitLabel: string;
  errors: Messages['errors'];
  onDone?: () => void;
  children: ReactNode;
}) {
  const [state, dispatch, pending] = useActionState<StaffActionState, FormData>(action, {
    status: 'idle',
  });
  const formRef = useRef<HTMLFormElement>(null);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  useEffect(() => {
    if (state.status === 'done' || state.status === 'ok') {
      formRef.current?.reset();
      onDoneRef.current?.();
    }
  }, [state]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => dispatch(data));
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="grid gap-3">
      <input type="hidden" name="locale" value={locale} />
      {children}
      <Button type="submit" size="lg" disabled={pending}>
        {submitLabel}
      </Button>
      <p aria-live="polite" className="text-sm">
        {state.status === 'error' && (
          <span role="alert" className="text-destructive-text">
            {errors[state.error]}
          </span>
        )}
        {state.status === 'done' && <span className="font-medium">{state.message}</span>}
      </p>
    </form>
  );
}

export function CashSessionPanel({
  locale,
  session,
  messages,
}: {
  locale: Locale;
  session: { summary: string; expected: string } | null;
  messages: StaffMessages;
}) {
  const t = messages.staff;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.cashSession}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        {session ? (
          <>
            <p className="text-sm text-muted-foreground">{session.summary}</p>
            <p className="font-semibold">{session.expected}</p>
            <StaffForm
              action={closeCashSession}
              locale={locale}
              submitLabel={t.closeSession}
              errors={messages.errors}
            >
              <Field label={t.countedCash}>
                <input name="countedCash" inputMode="decimal" required className={control} />
              </Field>
              <Field label={t.note}>
                <input name="note" maxLength={500} className={control} />
              </Field>
            </StaffForm>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t.noSession}</p>
            <StaffForm
              action={openCashSession}
              locale={locale}
              submitLabel={t.openSession}
              errors={messages.errors}
            >
              <Field label={t.openingFloat}>
                <input
                  name="openingFloat"
                  inputMode="decimal"
                  required
                  defaultValue="0"
                  className={control}
                />
              </Field>
            </StaffForm>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function WalkInForm({
  locale,
  slots,
  messages,
}: {
  locale: Locale;
  slots: { resourceId: string; startsAt: string; label: string }[];
  messages: StaffMessages;
}) {
  const t = messages.staff;
  // A fresh key per booking: a double-tapped submit reuses it and the server returns the first result.
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [slotIndex, setSlotIndex] = useState(0);
  const slot = slots[slotIndex];

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.walkIn}</CardTitle>
      </CardHeader>
      <CardContent>
        <StaffForm
          action={createWalkIn}
          locale={locale}
          submitLabel={t.create}
          errors={messages.errors}
          onDone={() => {
            setIdempotencyKey(crypto.randomUUID());
            setSlotIndex(0);
          }}
        >
          <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
          <input type="hidden" name="resourceId" value={slot?.resourceId ?? ''} />
          <input type="hidden" name="startsAt" value={slot?.startsAt ?? ''} />
          <Field label={t.slot}>
            <select
              className={control}
              value={slotIndex}
              onChange={(e) => setSlotIndex(Number(e.target.value))}
              required
            >
              {slots.map((s, i) => (
                <option key={`${s.resourceId}|${s.startsAt}`} value={i}>
                  {s.label}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t.hours}>
              <select name="hours" defaultValue="1" className={control}>
                {[1, 2, 3, 4].map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t.method}>
              <select name="method" defaultValue="cash" className={control}>
                <option value="cash">{t.methods.cash}</option>
                <option value="upi_counter">{t.methods.upi_counter}</option>
              </select>
            </Field>
          </div>
          <Field label={t.customerName}>
            <input
              name="customerName"
              required
              maxLength={80}
              autoComplete="off"
              className={control}
            />
          </Field>
          <Field label={t.customerPhone}>
            <input name="customerPhone" inputMode="tel" autoComplete="off" className={control} />
          </Field>
          <Field label={t.amount}>
            <input
              name="amount"
              inputMode="decimal"
              placeholder={t.amountHint}
              className={control}
            />
          </Field>
        </StaffForm>
      </CardContent>
    </Card>
  );
}

export function PoolWalkInForm({
  locale,
  sessions,
  messages,
}: {
  locale: Locale;
  sessions: { id: string; label: string; seatsLeft: number }[];
  messages: StaffMessages;
}) {
  const t = messages.staff;
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [sessionId, setSessionId] = useState(sessions[0]?.id ?? '');
  const session = sessions.find((s) => s.id === sessionId) ?? sessions[0];

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.poolWalkIn}</CardTitle>
      </CardHeader>
      <CardContent>
        {!session ? (
          <p className="text-sm text-muted-foreground">{t.noPoolSessions}</p>
        ) : (
          <StaffForm
            action={sellPoolSeats}
            locale={locale}
            submitLabel={t.create}
            errors={messages.errors}
            onDone={() => setIdempotencyKey(crypto.randomUUID())}
          >
            <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
            <Field label={t.session}>
              <select
                name="sessionId"
                className={control}
                value={session.id}
                onChange={(e) => setSessionId(e.target.value)}
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t.seats}>
                <select name="seats" defaultValue="1" className={control}>
                  {Array.from({ length: Math.min(session.seatsLeft, 20) }, (_, i) => i + 1).map(
                    (n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ),
                  )}
                </select>
              </Field>
              <Field label={t.method}>
                <select name="method" defaultValue="cash" className={control}>
                  <option value="cash">{t.methods.cash}</option>
                  <option value="upi_counter">{t.methods.upi_counter}</option>
                </select>
              </Field>
            </div>
            <Field label={t.customerName}>
              <input
                name="customerName"
                required
                maxLength={80}
                autoComplete="off"
                className={control}
              />
            </Field>
            <Field label={t.customerPhone}>
              <input name="customerPhone" inputMode="tel" autoComplete="off" className={control} />
            </Field>
            <Field label={t.amount}>
              <input
                name="amount"
                inputMode="decimal"
                placeholder={t.amountHint}
                className={control}
              />
            </Field>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="declared"
                required
                className="mt-1 size-4 accent-primary"
              />
              {t.declaredInPerson}
            </label>
          </StaffForm>
        )}
      </CardContent>
    </Card>
  );
}

export function SellMembershipForm({
  locale,
  plans,
  messages,
}: {
  locale: Locale;
  plans: { id: string; label: string }[];
  messages: StaffMessages;
}) {
  const t = messages.staff;
  // A fresh key per sale so a double-tapped submit is recorded once.
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.sellMembership}</CardTitle>
      </CardHeader>
      <CardContent>
        <StaffForm
          action={sellMembership}
          locale={locale}
          submitLabel={t.sell}
          errors={messages.errors}
          onDone={() => setIdempotencyKey(crypto.randomUUID())}
        >
          <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
          <Field label={t.memberPhone}>
            <input name="phone" inputMode="tel" required autoComplete="off" className={control} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t.plan}>
              <select name="planId" className={control} required>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t.method}>
              <select name="method" defaultValue="cash" className={control}>
                <option value="cash">{t.methods.cash}</option>
                <option value="upi_counter">{t.methods.upi_counter}</option>
              </select>
            </Field>
          </div>
        </StaffForm>
      </CardContent>
    </Card>
  );
}
