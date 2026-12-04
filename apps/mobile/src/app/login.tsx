import {
  authErrorCode,
  firstIssueCode,
  formatMessage,
  requestOtpSchema,
  verifyOtpSchema,
  type ErrorCode,
} from '@arena/shared';
import { useState } from 'react';
import { ErrorText, Field, Logo, PrimaryButton, Screen, Subtitle, Title } from '@/components/ui';
import { useI18n } from '@/lib/locale';
import { supabase } from '@/lib/supabase';

type Step = { kind: 'phone' } | { kind: 'otp'; phone: string };

export default function LoginScreen() {
  const { messages } = useI18n();
  const t = messages.login;
  const [step, setStep] = useState<Step>({ kind: 'phone' });
  const [phoneInput, setPhoneInput] = useState('');
  const [otp, setOtp] = useState('');
  const [error, setError] = useState<ErrorCode | null>(null);
  const [pending, setPending] = useState(false);
  const errorMessage = error ? messages.errors[error] : null;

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

  function onSubmitPhone() {
    const parsed = requestOtpSchema.safeParse({ phone: phoneInput });
    if (!parsed.success) return setError(firstIssueCode(parsed.error));
    void sendOtp(parsed.data.phone);
  }

  // On success the session changes and the root layout's guards move the user on.
  function onSubmitOtp(phone: string) {
    const parsed = verifyOtpSchema.safeParse({ phone, token: otp });
    if (!parsed.success) return setError(firstIssueCode(parsed.error));
    void run(async () => {
      const { error: verifyError } = await supabase.auth.verifyOtp({
        phone: parsed.data.phone,
        token: parsed.data.token,
        type: 'sms',
      });
      if (verifyError) throw verifyError;
    });
  }

  if (step.kind === 'phone') {
    return (
      <Screen>
        <Logo />
        <Title>{t.title}</Title>
        <Subtitle>{t.subtitle}</Subtitle>
        <Field
          label={`${t.phoneLabel} (+91)`}
          value={phoneInput}
          onChangeText={setPhoneInput}
          keyboardType="phone-pad"
          textContentType="telephoneNumber"
          autoComplete="tel"
          placeholder={t.phonePlaceholder}
          autoFocus
          returnKeyType="send"
          onSubmitEditing={onSubmitPhone}
        />
        <ErrorText message={errorMessage} />
        <PrimaryButton title={t.sendCode} onPress={onSubmitPhone} loading={pending} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Logo />
      <Title>{t.otpTitle}</Title>
      <Subtitle>{formatMessage(t.sentTo, { phone: step.phone })}</Subtitle>
      <Field
        label={t.otpLabel}
        value={otp}
        onChangeText={(text) => setOtp(text.replace(/\D/g, ''))}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={6}
        autoFocus
        returnKeyType="done"
        onSubmitEditing={() => onSubmitOtp(step.phone)}
      />
      <ErrorText message={errorMessage} />
      <PrimaryButton title={t.verify} onPress={() => onSubmitOtp(step.phone)} loading={pending} />
      <PrimaryButton
        title={t.resend}
        variant="link"
        onPress={() => void sendOtp(step.phone)}
        loading={pending}
      />
      <PrimaryButton
        title={t.changeNumber}
        variant="link"
        onPress={() => {
          setError(null);
          setStep({ kind: 'phone' });
        }}
      />
    </Screen>
  );
}
