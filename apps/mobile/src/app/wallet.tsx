import {
  colors,
  dataErrorCode,
  fontSize,
  formatMessage,
  formatPaise,
  radius,
  spacing,
  type ErrorCode,
  type WalletReason,
} from '@arena/shared';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { RefreshControl, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ErrorText, Field, PrimaryButton, Subtitle, Title } from '@/components/ui';
import { settingInt } from '@/lib/booking';
import { fonts } from '@/lib/fonts';
import { useI18n } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';

type Loaded = {
  balance: number;
  reward: number;
  code: string;
  referred: boolean;
  history: { id: string; amount_paise: number; reason: string; created_at: string }[];
};

async function fetchWallet(userId: string): Promise<Loaded | null> {
  const [balance, reward, me, history] = await Promise.all([
    supabase.rpc('wallet_balance', {}),
    settingInt('referral.reward_paise'),
    supabase.from('profiles').select('referral_code, referred_by').eq('id', userId).single(),
    supabase
      .from('wallet_transactions')
      .select('id, amount_paise, reason, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(100),
  ]);
  if (balance.error || me.error || history.error) return null;
  return {
    balance: balance.data,
    reward: reward ?? 0,
    code: me.data.referral_code,
    referred: me.data.referred_by !== null,
    history: history.data,
  };
}

/** Wallet balance, history and referral code (README §11.1 screen 8). */
export default function WalletScreen() {
  const { locale, messages } = useI18n();
  const t = messages.wallet;
  const router = useRouter();
  const { profile } = useSession();
  const userId = profile?.userId;
  const [data, setData] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [code, setCode] = useState('');
  const [error, setError] = useState<ErrorCode | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetchWallet(userId).then((result) => {
      if (!active) return;
      setData(result);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [userId, reloadKey]);

  async function applyCode() {
    setPending(true);
    setError(null);
    const { error: applyError } = await supabase.rpc('apply_referral_code', { _code: code.trim() });
    setPending(false);
    if (applyError) {
      setError(dataErrorCode(applyError));
      return;
    }
    setSaved(true);
    setReloadKey((k) => k + 1);
  }

  const reward = data ? formatPaise(data.reward, locale) : '';

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={() => setReloadKey((k) => k + 1)} />
        }
      >
        <PrimaryButton
          title={`← ${messages.common.back}`}
          variant="link"
          onPress={() => router.back()}
        />
        <Title>{t.title}</Title>
        <ErrorText message={!loading && !data ? messages.errors.network : null} />
        {data && (
          <>
            <View style={styles.card}>
              <Text style={styles.meta}>{t.balance}</Text>
              <Text style={styles.balance}>{formatPaise(data.balance, locale)}</Text>
            </View>

            {data.reward > 0 && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>{t.referralTitle}</Text>
                <Text style={styles.meta}>{formatMessage(t.referralBody, { amount: reward })}</Text>
                <Text style={styles.meta}>{t.yourCode}</Text>
                <Text style={styles.code} selectable>
                  {data.code}
                </Text>
                <PrimaryButton
                  title={t.share}
                  variant="outline"
                  onPress={() =>
                    void Share.share({
                      message: formatMessage(t.shareText, { code: data.code, amount: reward }),
                    })
                  }
                />
                {data.referred ? (
                  <Text style={styles.meta}>{saved ? t.codeApplied : t.referredAlready}</Text>
                ) : (
                  <>
                    <Text style={styles.cardTitle}>{t.haveCode}</Text>
                    <Field
                      label={t.friendCode}
                      value={code}
                      onChangeText={setCode}
                      autoCapitalize="characters"
                      autoCorrect={false}
                      maxLength={20}
                    />
                    <ErrorText message={error ? messages.errors[error] : null} />
                    <PrimaryButton title={t.applyCode} loading={pending} onPress={applyCode} />
                  </>
                )}
              </View>
            )}

            <Text style={styles.cardTitle}>{t.history}</Text>
            {data.history.length === 0 && <Subtitle>{t.none}</Subtitle>}
            {data.history.map((tx) => (
              <View key={tx.id} style={styles.row}>
                <View style={styles.flex}>
                  <Text style={styles.value}>
                    {t.reasons[tx.reason as WalletReason] ?? tx.reason}
                  </Text>
                  <Text style={styles.meta}>{tx.created_at.slice(0, 10)}</Text>
                </View>
                <Text style={tx.amount_paise > 0 ? styles.credit : styles.value}>
                  {tx.amount_paise > 0 ? '+' : '−'}
                  {formatPaise(Math.abs(tx.amount_paise), locale)}
                </Text>
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.md },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardTitle: { fontFamily: fonts.heading, fontSize: fontSize.md, color: colors.foreground },
  balance: { fontFamily: fonts.heading, fontSize: fontSize.xl, color: colors.foreground },
  code: {
    fontFamily: fonts.heading,
    fontSize: fontSize.xl,
    letterSpacing: 4,
    color: colors.primary,
  },
  meta: { fontFamily: fonts.body, fontSize: fontSize.sm, color: colors.mutedForeground },
  value: { fontFamily: fonts.body, fontSize: fontSize.md, color: colors.foreground },
  credit: { fontFamily: fonts.bodySemiBold, fontSize: fontSize.md, color: colors.foreground },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  flex: { flex: 1 },
});
