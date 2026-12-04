import {
  authErrorCode,
  completeProfileSchema,
  firstIssueCode,
  type ErrorCode,
} from '@arena/shared';
import { useState } from 'react';
import { ErrorText, Field, PrimaryButton, Screen, Subtitle, Title } from '@/components/ui';
import { useI18n } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';

export default function CompleteProfileScreen() {
  const { messages } = useI18n();
  const t = messages.login;
  const { session, refreshProfile } = useSession();
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState<ErrorCode | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit() {
    const parsed = completeProfileSchema.safeParse({ fullName });
    if (!parsed.success) return setError(firstIssueCode(parsed.error));
    if (!session) return;

    setError(null);
    setPending(true);
    const { error: updateError } = await supabase
      .from('profiles')
      .update({ full_name: parsed.data.fullName })
      .eq('id', session.user.id);
    if (updateError) {
      setError(authErrorCode(updateError));
      setPending(false);
      return;
    }
    // Guards in the root layout navigate to home once the profile has a name.
    await refreshProfile();
  }

  return (
    <Screen>
      <Title>{t.nameTitle}</Title>
      <Subtitle>{t.nameSubtitle}</Subtitle>
      <Field
        label={t.nameLabel}
        value={fullName}
        onChangeText={setFullName}
        textContentType="name"
        autoComplete="name"
        autoCapitalize="words"
        autoFocus
        returnKeyType="done"
        onSubmitEditing={onSubmit}
      />
      <ErrorText message={error ? messages.errors[error] : null} />
      <PrimaryButton title={t.continue} onPress={onSubmit} loading={pending} />
    </Screen>
  );
}
