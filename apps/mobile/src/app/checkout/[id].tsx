import {
  colors,
  couponCodeSchema,
  dataErrorCode,
  firstIssueCode,
  fontSize,
  formatMessage,
  formatPaise,
  parseTstzRange,
  radius,
  spacing,
  toLocalDateTime,
  type CheckoutPageInput,
  type Database,
  type ErrorCode,
} from '@arena/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { QrCode } from '@/components/qr-code';
import { RazorpaySheet } from '@/components/razorpay-sheet';
import { ErrorText, Field, PrimaryButton, Subtitle, Title } from '@/components/ui';
import { createRazorpayOrder, DEFAULT_TIME_ZONE, formatClock, settingInt } from '@/lib/booking';
import { fonts } from '@/lib/fonts';
import { useI18n } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';

type Booking = Database['public']['Tables']['bookings']['Row'];
type Loaded = {
  booking: Booking;
  court: { name_en: string; name_hi: string } | null;
  timeZone: string;
  wallet: number;
  freeBeforeHours: number;
  refunded: boolean;
  token: string | null;
};

async function fetchCheckout(id: string): Promise<Loaded | null> {
  const { data: booking, error } = await supabase
    .from('bookings')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error || !booking) return null;
  const [court, venue, wallet, freeBeforeHours, paid] = await Promise.all([
    supabase
      .from('resources')
      .select('name_en, name_hi')
      .eq('id', booking.resource_id)
      .maybeSingle(),
    supabase.from('venues').select('timezone').limit(1).maybeSingle(),
    supabase.rpc('wallet_balance', {}),
    settingInt('cancellation.free_before_hours'),
    supabase
      .from('payments')
      .select('id', { count: 'exact', head: true })
      .eq('booking_id', id)
      .eq('status', 'paid'),
  ]);
  const token =
    booking.status === 'confirmed'
      ? ((await supabase.rpc('issue_checkin_token', { _booking_id: id })).data ?? null)
      : null;
  return {
    booking,
    court: court.data ?? null,
    timeZone: venue.data?.timezone ?? DEFAULT_TIME_ZONE,
    wallet: wallet.data ?? 0,
    freeBeforeHours: freeBeforeHours ?? 0,
    refunded: (paid.count ?? 0) > 0,
    token,
  };
}

/** Checkout for a held booking (README §7.4/§7.6): coupon, wallet or Razorpay, then the QR. */
export default function CheckoutScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { locale, messages } = useI18n();
  const t = messages.checkout;
  const router = useRouter();
  const { profile, session } = useSession();
  const [data, setData] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [coupon, setCoupon] = useState('');
  const [error, setError] = useState<ErrorCode | null>(null);
  const [pending, setPending] = useState(false);
  const [checkout, setCheckout] = useState<CheckoutPageInput | null>(null);
  const [awaitingWebhook, setAwaitingWebhook] = useState(false);

  useEffect(() => {
    let active = true;
    fetchCheckout(id).then((result) => {
      if (!active) return;
      setData(result);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [id, reloadKey]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const status = data?.booking.status;
  // Only the Razorpay webhook confirms online payments; poll until the booking changes.
  useEffect(() => {
    if (!awaitingWebhook || status !== 'held') return;
    const timer = setInterval(() => setReloadKey((k) => k + 1), 3000);
    return () => clearInterval(timer);
  }, [awaitingWebhook, status]);

  const reload = () => setReloadKey((k) => k + 1);

  async function run(action: () => PromiseLike<{ error: unknown }>) {
    setPending(true);
    setError(null);
    const { error: actionError } = await action();
    setPending(false);
    if (actionError) setError(dataErrorCode(actionError));
    else reload();
  }

  function applyCoupon(remove: boolean) {
    const parsed = couponCodeSchema.safeParse(remove ? '' : coupon);
    if (!parsed.success) {
      setError(firstIssueCode(parsed.error));
      return;
    }
    void run(() =>
      supabase.rpc('apply_coupon', { _booking_id: id, _code: remove ? null : parsed.data || null }),
    );
  }

  async function payOnline(booking: Booking) {
    setPending(true);
    setError(null);
    const order = await createRazorpayOrder({ bookingId: booking.id });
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

  const back = (
    <PrimaryButton
      title={`← ${messages.common.back}`}
      variant="link"
      onPress={() => router.back()}
    />
  );

  if (!data) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.content}>
          {back}
          <ErrorText message={loading ? null : messages.errors.network} />
        </View>
      </SafeAreaView>
    );
  }

  const { booking, timeZone: tz } = data;
  const range = parseTstzRange(booking.time_range);
  const courtName = data.court ? (locale === 'hi' ? data.court.name_hi : data.court.name_en) : '';
  const when = range
    ? `${toLocalDateTime(range.start, tz).date}, ${formatClock(range.start, tz)}–${formatClock(range.end, tz)}`
    : '';
  const whenLine = `${when}${booking.seats > 1 ? ` · ${formatMessage(t.seats, { count: booking.seats })}` : ''}`;
  const summary = `${courtName} · ${whenLine}`;
  const remaining = booking.hold_expires_at
    ? Math.max(0, Math.floor((new Date(booking.hold_expires_at).getTime() - now) / 1000))
    : 0;
  const holdLive = booking.status === 'held' && remaining > 0;
  const amount = formatPaise(booking.final_paise, locale);

  let body;
  if (['confirmed', 'checked_in', 'completed'].includes(booking.status)) {
    body = (
      <>
        <Title>{t.confirmedTitle}</Title>
        <Subtitle>{summary}</Subtitle>
        {data.token ? (
          <>
            <Subtitle>{t.confirmedBody}</Subtitle>
            <View style={styles.qr}>
              <QrCode value={data.token} size={240} label={t.qrAlt} />
            </View>
            {booking.qr_secret && (
              <Text
                style={styles.code}
                accessibilityLabel={`${t.checkinCode} ${booking.qr_secret}`}
              >
                {booking.qr_secret}
              </Text>
            )}
          </>
        ) : (
          <Text style={styles.strong}>{messages.bookings.status[booking.status]}</Text>
        )}
        <PrimaryButton
          title={t.myBookings}
          variant="outline"
          onPress={() => router.replace('/bookings')}
        />
      </>
    );
  } else if (!holdLive) {
    body = (
      <>
        <Title>{data.refunded ? t.refundedTitle : t.holdExpired}</Title>
        <Subtitle>{summary}</Subtitle>
        <Subtitle>{data.refunded ? t.refundedBody : messages.errors.hold_expired}</Subtitle>
        <PrimaryButton title={t.backToBook} onPress={() => router.replace('/book')} />
      </>
    );
  } else if (awaitingWebhook) {
    body = (
      <>
        <Title>{t.paying}</Title>
        <Subtitle>{t.paymentPending}</Subtitle>
      </>
    );
  } else {
    body = (
      <>
        <Title>{t.title}</Title>
        <Text style={styles.meta} accessibilityRole="timer">
          {formatMessage(t.holdFor, {
            time: `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`,
          })}
        </Text>
        <View style={styles.card}>
          <Line label={t.court} value={courtName} />
          <Line label={t.when} value={whenLine} />
          <Line label={t.price} value={formatPaise(booking.price_paise, locale)} />
          {booking.list_price_paise !== null && booking.list_price_paise > booking.price_paise && (
            <Text style={styles.meta}>
              {formatMessage(t.memberPrice, {
                amount: formatPaise(booking.list_price_paise, locale),
              })}
            </Text>
          )}
          {booking.discount_paise > 0 && (
            <Line label={t.discount} value={`−${formatPaise(booking.discount_paise, locale)}`} />
          )}
          <Line label={t.toPay} value={amount} strong />
        </View>

        <Field
          label={t.coupon}
          value={coupon}
          onChangeText={setCoupon}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={30}
        />
        <View style={styles.row}>
          <View style={styles.flex}>
            <PrimaryButton
              title={t.apply}
              variant="outline"
              loading={pending}
              onPress={() => applyCoupon(false)}
            />
          </View>
          {booking.coupon_id !== null && (
            <View style={styles.flex}>
              <PrimaryButton
                title={t.remove}
                variant="outline"
                loading={pending}
                onPress={() => applyCoupon(true)}
              />
            </View>
          )}
        </View>

        <ErrorText message={error ? messages.errors[error] : null} />
        {booking.final_paise === 0 ? (
          <PrimaryButton
            title={t.confirmIncluded}
            loading={pending}
            onPress={() =>
              void run(() => supabase.rpc('pay_booking_with_wallet', { _booking_id: id }))
            }
          />
        ) : (
          <>
            <PrimaryButton
              title={formatMessage(t.payOnline, { amount })}
              loading={pending}
              onPress={() => void payOnline(booking)}
            />
            {data.wallet >= booking.final_paise && (
              <PrimaryButton
                title={formatMessage(t.payWallet, { amount })}
                variant="outline"
                loading={pending}
                onPress={() =>
                  void run(() => supabase.rpc('pay_booking_with_wallet', { _booking_id: id }))
                }
              />
            )}
          </>
        )}
        <Text style={styles.meta}>
          {formatMessage(t.walletBalance, { amount: formatPaise(data.wallet, locale) })}
        </Text>
        <Text style={styles.meta}>
          {formatMessage(t.cancellationPolicy, { hours: data.freeBeforeHours })}
        </Text>
        <PrimaryButton
          title={t.cancelHold}
          variant="link"
          loading={pending}
          onPress={async () => {
            setPending(true);
            await supabase.rpc('cancel_booking', { _booking_id: id });
            setPending(false);
            router.replace('/book');
          }}
        />
      </>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
      >
        {back}
        {body}
      </ScrollView>
      <RazorpaySheet
        checkout={checkout}
        closeLabel={messages.common.cancel}
        onResult={(result) => {
          setCheckout(null);
          if (result === 'paid') setAwaitingWebhook(true);
          if (result === 'failed') setError('network');
        }}
      />
    </SafeAreaView>
  );
}

function Line({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <View style={styles.row}>
      <Text style={strong ? styles.strong : styles.meta}>{label}</Text>
      <Text style={strong ? styles.strong : styles.value}>{value}</Text>
    </View>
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
    gap: spacing.xs,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  flex: { flex: 1 },
  meta: { fontFamily: fonts.body, fontSize: fontSize.sm, color: colors.mutedForeground },
  value: {
    fontFamily: fonts.body,
    fontSize: fontSize.sm,
    color: colors.foreground,
    flexShrink: 1,
    textAlign: 'right',
  },
  strong: { fontFamily: fonts.heading, fontSize: fontSize.md, color: colors.foreground },
  qr: {
    alignSelf: 'center',
    padding: spacing.sm,
    backgroundColor: '#FFFFFF',
    borderRadius: radius.md,
  },
  code: {
    alignSelf: 'center',
    fontFamily: fonts.heading,
    fontSize: fontSize.xl,
    letterSpacing: 6,
    color: colors.primary,
  },
});
