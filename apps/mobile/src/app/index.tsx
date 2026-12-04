import { authErrorCode, formatMessage, spacing, type ErrorCode } from '@arena/shared';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { ErrorText, PrimaryButton, Screen, Subtitle, Title } from '@/components/ui';
import { useI18n } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';

export default function HomeScreen() {
  const { locale, messages } = useI18n();
  const t = messages.account;
  const { session, profile } = useSession();
  const router = useRouter();
  const [error, setError] = useState<ErrorCode | null>(null);
  const [pending, setPending] = useState(false);
  const [membership, setMembership] = useState<{ plan: string; from: string; to: string } | null>(
    null,
  );
  const userId = profile?.userId;

  useEffect(() => {
    if (!userId) return;
    let active = true;
    supabase
      .from('memberships')
      .select('start_date, end_date, membership_plans(name_en, name_hi)')
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('start_date')
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (!active || !data?.start_date || !data.end_date) return;
        const plan = data.membership_plans as unknown as {
          name_en: string;
          name_hi: string;
        } | null;
        setMembership({
          plan: plan ? (locale === 'hi' ? plan.name_hi : plan.name_en) : '',
          from: data.start_date,
          to: data.end_date,
        });
      });
    return () => {
      active = false;
    };
  }, [userId, locale]);

  async function signOut() {
    setPending(true);
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) {
      setError(authErrorCode(signOutError));
      setPending(false);
    }
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.list}>
        <Title>{formatMessage(t.greeting, { name: profile?.fullName ?? '' })}</Title>
        <Subtitle>{session?.user.phone ? `+${session.user.phone}` : null}</Subtitle>
        <Subtitle>
          {t.roles}: {profile?.roles.map((role) => messages.roles[role]).join(', ')}
        </Subtitle>
        {membership && (
          <Subtitle>
            {messages.membership.current}: {membership.plan} ·{' '}
            {formatMessage(messages.membership.validRange, {
              from: membership.from,
              to: membership.to,
            })}
          </Subtitle>
        )}
        <ErrorText message={error ? messages.errors[error] : null} />
        <PrimaryButton title={messages.home.ctaBook} onPress={() => router.push('/book')} />
        <PrimaryButton
          title={messages.nav.bookings}
          variant="outline"
          onPress={() => router.push('/bookings')}
        />
        <PrimaryButton
          title={messages.nav.membership}
          variant="outline"
          onPress={() => router.push('/membership')}
        />
        <PrimaryButton
          title={messages.nav.wallet}
          variant="outline"
          onPress={() => router.push('/wallet')}
        />
        {profile?.roles.some((role) => role === 'staff' || role === 'admin') && (
          <PrimaryButton
            title={messages.nav.staff}
            variant="outline"
            onPress={() => router.push('/staff')}
          />
        )}
        {profile?.roles.includes('coach') && (
          <PrimaryButton
            title={messages.nav.coach}
            variant="outline"
            onPress={() => router.push('/coach')}
          />
        )}
        <PrimaryButton title={t.signOut} variant="outline" onPress={signOut} loading={pending} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.md, flexGrow: 1, justifyContent: 'center' },
});
