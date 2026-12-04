'use client';

import {
  authErrorCode,
  completeProfileSchema,
  firstIssueCode,
  formatMessage,
  requestOtpSchema,
  verifyOtpSchema,
  type ErrorCode,
  type Locale,
  type Messages,
} from '@arena/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { safeNextPath } from '@/lib/routes';
import { createClient } from '@/lib/supabase/client';

type Step =
  | { kind: 'checking' }
  | { kind: 'phone' }
  | { kind: 'otp'; phone: string }
  | { kind: 'name'; userId: string };

export function LoginFlow({
  locale,
  t,
  errors,
}: {
  locale: Locale;
  t: Messages['login'];
  errors: Messages['errors'];
}) {
  const router = useRouter();
  const next = safeNextPath(useSearchParams().get('next'), locale);
  const [supabase] = useState(createClient);
  const [step, setStep] = useState<Step>({ kind: 'checking' });
  const [phoneInput, setPhoneInput] = useState('');
  const [otp, setOtp] = useState('');
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState<ErrorCode | null>(null);
  const [pending, setPending] = useState(false);

  function finish() {
    router.replace(next);
    router.refresh();
  }

  async function routeSignedInUser(userId: string) {
    const { data, error: profileError } = await supabase
      .from('profiles')
      .select('full_name')
      .eq('id', userId)
      .single();
    if (profileError) throw profileError;
    if (data.full_name) finish();
    else setStep({ kind: 'name', userId });
  }

  // A signed-in user without a name (e.g. closed the tab mid-signup) resumes at the name step.
  useEffect(() => {
    let active = true;
    supabase.auth.getUser().then(async ({ data }) => {
      if (!active) return;
      if (data.user) await routeSignedInUser(data.user.id);
      else setStep({ kind: 'phone' });
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(action: () => Promise<void>) {
    setError(null);
    setPending(true);
    try {
      await action();
    } catch (cause) {
      setError(authErrorCode(cause));
    } finally {
      setPending(false);
    }
  }

  function sendOtp(phone: string) {
    return run(async () => {
      const { error: otpError } = await supabase.auth.signInWithOtp({ phone });
      if (otpError) throw otpError;
      setOtp('');
      setStep({ kind: 'otp', phone });
    });
  }

  function onSubmitPhone(event: FormEvent) {
    event.preventDefault();
    const parsed = requestOtpSchema.safeParse({ phone: phoneInput });
    if (!parsed.success) return setError(firstIssueCode(parsed.error));
    void sendOtp(parsed.data.phone);
  }

  function onSubmitOtp(event: FormEvent, phone: string) {
    event.preventDefault();
    const parsed = verifyOtpSchema.safeParse({ phone, token: otp });
    if (!parsed.success) return setError(firstIssueCode(parsed.error));
    void run(async () => {
      const { data, error: verifyError } = await supabase.auth.verifyOtp({
        phone: parsed.data.phone,
        token: parsed.data.token,
        type: 'sms',
      });
      if (verifyError) throw verifyError;
      if (!data.user) throw new Error('verifyOtp returned no user');
      await routeSignedInUser(data.user.id);
    });
  }

  function onSubmitName(event: FormEvent, userId: string) {
    event.preventDefault();
    const parsed = completeProfileSchema.safeParse({ fullName });
    if (!parsed.success) return setError(firstIssueCode(parsed.error));
    void run(async () => {
      const { error: updateError } = await supabase
        .from('profiles')
        .update({ full_name: parsed.data.fullName })
        .eq('id', userId);
      if (updateError) throw updateError;
      finish();
    });
  }

  const errorMessage = error ? (
    <p role="alert" className="text-sm text-destructive-text">
      {errors[error]}
    </p>
  ) : null;

  if (step.kind === 'checking') {
    return <div className="h-64 animate-pulse rounded-xl bg-muted" aria-busy="true" />;
  }

  if (step.kind === 'phone') {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t.title}</CardTitle>
          <CardDescription>{t.subtitle}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmitPhone} className="grid gap-4" noValidate>
            <div className="grid gap-2">
              <Label htmlFor="phone">{t.phoneLabel}</Label>
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground">+91</span>
                <Input
                  id="phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  placeholder={t.phonePlaceholder}
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  aria-invalid={Boolean(error)}
                  autoFocus
                />
              </div>
            </div>
            {errorMessage}
            <Button type="submit" disabled={pending}>
              {pending ? t.sending : t.sendCode}
            </Button>
          </form>
        </CardContent>
      </Card>
    );
  }

  if (step.kind === 'otp') {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t.otpTitle}</CardTitle>
          <CardDescription>{formatMessage(t.sentTo, { phone: step.phone })}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => onSubmitOtp(e, step.phone)} className="grid gap-4" noValidate>
            <div className="grid gap-2">
              <Label htmlFor="otp">{t.otpLabel}</Label>
              <Input
                id="otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                aria-invalid={Boolean(error)}
                autoFocus
              />
            </div>
            {errorMessage}
            <Button type="submit" disabled={pending}>
              {pending ? t.verifying : t.verify}
            </Button>
            <div className="flex justify-between">
              <Button
                type="button"
                variant="link"
                className="px-0"
                onClick={() => {
                  setError(null);
                  setStep({ kind: 'phone' });
                }}
              >
                {t.changeNumber}
              </Button>
              <Button
                type="button"
                variant="link"
                className="px-0"
                disabled={pending}
                onClick={() => void sendOtp(step.phone)}
              >
                {t.resend}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.nameTitle}</CardTitle>
        <CardDescription>{t.nameSubtitle}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={(e) => onSubmitName(e, step.userId)} className="grid gap-4" noValidate>
          <div className="grid gap-2">
            <Label htmlFor="fullName">{t.nameLabel}</Label>
            <Input
              id="fullName"
              autoComplete="name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              aria-invalid={Boolean(error)}
              autoFocus
            />
          </div>
          {errorMessage}
          <Button type="submit" disabled={pending}>
            {pending ? t.saving : t.continue}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
