import {
  colors,
  dataErrorCode,
  fontSize,
  formatMessage,
  formatPaise,
  planBenefitLines,
  radius,
  spacing,
  type CheckoutPageInput,
  type Database,
  type ErrorCode,
} from '@arena/shared';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { QrCode } from '@/components/qr-code';
import { RazorpaySheet } from '@/components/razorpay-sheet';
import { ErrorText, PrimaryButton, Subtitle, Title } from '@/components/ui';
import { createRazorpayOrder, settingInt } from '@/lib/booking';
import { fonts } from '@/lib/fonts';
import { useI18n } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';

type Plan = Database['public']['Tables']['membership_plans']['Row'];
type Membership = Database['public']['Tables']['memberships']['Row'];
type Loaded = {
  plans: Plan[];
  sportName: Map<string, { en: string; hi: string }>;
  memberships: Membership[];
  wallet: number;
};

async function fetchMembership(userId: string): Promise<Loaded | null> {
  const [plans, sports, memberships, wallet] = await Promise.all([
    supabase.from('membership_plans').select('*').eq('is_active', true).order('sort_order'),
    supabase.from('sports').select('id, name_en, name_hi'),
    supabase
      .from('memberships')
      .select('*')
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('start_date'),
    supabase.rpc('wallet_balance', {}),
  ]);
  if (plans.error || sports.error || memberships.error) return null;
  return {
    plans: plans.data,
    sportName: new Map(sports.data.map((s) => [s.id, { en: s.name_en, hi: s.name_hi }])),
    memberships: memberships.data,
    wallet: wallet.data ?? 0,
  };
}

/** Rotating member QR; hidden unless the membership is valid today (the RPC checks). */
function MemberPassCard({ title, hint }: { title: string; hint: string }) {
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      const [{ data, error }, seconds] = await Promise.all([
        supabase.rpc('issue_member_pass', {}),
        settingInt('membership.pass_seconds'),
      ]);
      if (!active) return;
      setToken(error ? null : data);
      if (!error) timer = setTimeout(refresh, Math.max((seconds ?? 60) - 10, 20) * 1000);
    }
    void refresh();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!token) return null;
  return (
    <View style={[styles.card, styles.pass]}>
      <Text style={[styles.cardTitle, styles.passText]}>{title}</Text>
      <View style={styles.qr}>
        <QrCode value={token} size={200} label={title} />
      </View>
      <Text style={[styles.meta, styles.passText]}>{hint}</Text>
    </View>
  );
}

/** Plans, current membership and purchase (README §11.1 "Membership"). */
export default function MembershipScreen() {
  const { locale, messages } = useI18n();
  const t = messages.membership;
  const router = useRouter();
  const { profile, session } = useSession();
  const userId = profile?.userId;
  const [data, setData] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState<ErrorCode | null>(null);
  const [pending, setPending] = useState(false);
  const [checkout, setCheckout] = useState<CheckoutPageInput | null>(null);
  // Active-membership count when an online payment finished; null when not waiting.
  const [waitingFrom, setWaitingFrom] = useState<number | null>(null);
  const awaitingWebhook = waitingFrom !== null;

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetchMembership(userId).then((result) => {
      if (!active) return;
      setData(result);
      setLoading(false);
      if (result) {
        setWaitingFrom((from) => (from !== null && result.memberships.length > from ? null : from));
      }
    });
    return () => {
      active = false;
    };
  }, [userId, reloadKey]);

  // The webhook activates the membership; poll until it shows up.
  useEffect(() => {
    if (!awaitingWebhook) return;
    const timer = setInterval(() => setReloadKey((k) => k + 1), 3000);
    return () => clearInterval(timer);
  }, [awaitingWebhook]);

  const reload = () => setReloadKey((k) => k + 1);
  const name = (row: { name_en: string; name_hi: string }) =>
    locale === 'hi' ? row.name_hi : row.name_en;

  async function buy(plan: Plan, method: 'online' | 'wallet') {
    setPending(true);
    setError(null);
    const started = await supabase.rpc('start_membership_purchase', { _plan_id: plan.id });
    if (started.error || !started.data) {
      setPending(false);
      setError(dataErrorCode(started.error));
      return;
    }
    if (method === 'wallet') {
      const { error: walletError } = await supabase.rpc('buy_membership_with_wallet', {
        _membership_id: started.data,
      });
      setPending(false);
      if (walletError) setError(dataErrorCode(walletError));
      else reload();
      return;
    }
    const order = await createRazorpayOrder({ membershipId: started.data });
    setPending(false);
    if (typeof order === 'string') {
      setError(order);
      return;
    }
    setCheckout({
      keyId: order.keyId,
      orderId: order.orderId,
      amountPaise: order.amountPaise,
      prefill: {
        contact: session?.user.phone ? `+${session.user.phone}` : undefined,
        name: profile?.fullName ?? undefined,
      },
    });
  }

  const current = data?.memberships[0];
  const currentPlan = data?.plans.find((p) => p.id === current?.plan_id);
  const sportNames = new Map(
    [...(data?.sportName ?? [])].map(([id, n]) => [id, locale === 'hi' ? n.hi : n.en]),
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
      >
        <PrimaryButton
          title={`← ${messages.common.back}`}
          variant="link"
          onPress={() => router.back()}
        />
        <Title>{t.title}</Title>
        <ErrorText message={!loading && !data ? messages.errors.network : null} />
        {current?.start_date && current.end_date && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              {t.current}: {currentPlan ? name(currentPlan) : ''}
            </Text>
            <Text style={styles.meta}>
              {formatMessage(t.validRange, { from: current.start_date, to: current.end_date })}
            </Text>
          </View>
        )}
        {data && !current && <Subtitle>{t.none}</Subtitle>}
        {current && <MemberPassCard title={t.passTitle} hint={t.passHint} />}
        {awaitingWebhook && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{messages.checkout.paying}</Text>
            <Text style={styles.meta}>{messages.checkout.paymentPending}</Text>
          </View>
        )}
        <ErrorText message={error ? messages.errors[error] : null} />
        {current && <Text style={styles.meta}>{t.renewalNote}</Text>}

        {data?.plans.map((plan) => {
          const amount = formatPaise(plan.price_paise, locale);
          return (
            <View key={plan.id} style={styles.card}>
              <Text style={styles.cardTitle}>{name(plan)}</Text>
              <Text style={styles.price}>{amount}</Text>
              {planBenefitLines(plan, locale, t, sportNames).map((line) => (
                <Text key={line} style={styles.meta}>
                  • {line}
                </Text>
              ))}
              {!awaitingWebhook && (
                <>
                  <PrimaryButton
                    title={formatMessage(t.buyOnline, { amount })}
                    loading={pending}
                    onPress={() => void buy(plan, 'online')}
                  />
                  {data.wallet >= plan.price_paise && (
                    <PrimaryButton
                      title={formatMessage(t.buyWallet, { amount })}
                      variant="outline"
                      loading={pending}
                      onPress={() => void buy(plan, 'wallet')}
                    />
                  )}
                </>
              )}
            </View>
          );
        })}
      </ScrollView>
      <RazorpaySheet
        checkout={checkout}
        closeLabel={messages.common.cancel}
        onResult={(result) => {
          setCheckout(null);
          if (result === 'paid') setWaitingFrom(data?.memberships.length ?? 0);
          if (result === 'failed') setError('network');
        }}
      />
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
  price: { fontFamily: fonts.heading, fontSize: fontSize.xl, color: colors.foreground },
  meta: { fontFamily: fonts.body, fontSize: fontSize.sm, color: colors.mutedForeground },
  pass: { backgroundColor: colors.primary, borderColor: colors.primary, alignItems: 'center' },
  passText: { color: colors.primaryForeground, textAlign: 'center' },
  qr: { padding: spacing.sm, backgroundColor: '#FFFFFF', borderRadius: radius.md },
});
