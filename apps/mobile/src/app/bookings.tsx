import {
  colors,
  fontSize,
  formatPaise,
  minutesToTime,
  parseTstzRange,
  radius,
  spacing,
  toLocalDateTime,
  type Database,
} from '@arena/shared';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { QrCode } from '@/components/qr-code';
import { ErrorText, PrimaryButton, Subtitle, Title } from '@/components/ui';
import { fonts } from '@/lib/fonts';
import { useI18n } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';

type Booking = Database['public']['Tables']['bookings']['Row'];
type Row = Booking & { start: Date; end: Date; court: string; token: string | null };

// Replaced by the venue's timezone once loaded.
const DEFAULT_TIME_ZONE = 'Asia/Kolkata';

/** Upcoming confirmed/checked-in bookings, each with a signed check-in token; null on failure. */
async function fetchUpcoming(
  userId: string,
  locale: 'hi' | 'en',
): Promise<{ rows: Row[]; timeZone: string } | null> {
  const [bookings, courts, venue] = await Promise.all([
    supabase
      .from('bookings')
      .select('*')
      .eq('user_id', userId)
      .in('status', ['confirmed', 'checked_in'])
      .order('time_range'),
    supabase.from('resources').select('id, name_en, name_hi'),
    supabase.from('venues').select('timezone').limit(1).maybeSingle(),
  ]);
  if (bookings.error || courts.error) return null;
  const now = Date.now();
  const upcoming = bookings.data.flatMap((b) => {
    const range = parseTstzRange(b.time_range);
    if (!range || range.end.getTime() < now) return [];
    const court = courts.data.find((c) => c.id === b.resource_id);
    return [
      {
        ...b,
        start: range.start,
        end: range.end,
        court: court ? (locale === 'hi' ? court.name_hi : court.name_en) : '',
      },
    ];
  });
  const rows = await Promise.all(
    upcoming.map(async (b) => {
      if (b.status !== 'confirmed') return { ...b, token: null };
      const { data } = await supabase.rpc('issue_checkin_token', { _booking_id: b.id });
      return { ...b, token: data ?? null };
    }),
  );
  return { rows, timeZone: venue.data?.timezone ?? DEFAULT_TIME_ZONE };
}

/** Upcoming bookings with their check-in QR (README §11.1 "My Bookings – show QR"). */
export default function BookingsScreen() {
  const { locale, messages } = useI18n();
  const { profile } = useSession();
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [timeZone, setTimeZone] = useState(DEFAULT_TIME_ZONE);
  const [reloadKey, setReloadKey] = useState(0);
  const userId = profile?.userId;

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetchUpcoming(userId, locale).then((result) => {
      if (!active) return;
      if (result) {
        setRows(result.rows);
        setTimeZone(result.timeZone);
      }
      setFailed(result === null);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [userId, locale, reloadKey]);

  function refresh() {
    setLoading(true);
    setReloadKey((k) => k + 1);
  }

  const time = (d: Date) => minutesToTime(toLocalDateTime(d, timeZone).minutes);
  const day = (d: Date) => toLocalDateTime(d, timeZone).date;

  return (
    <SafeAreaView style={styles.safeArea}>
      <FlatList
        contentContainerStyle={styles.list}
        data={rows}
        keyExtractor={(b) => b.id}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <PrimaryButton
              title={`← ${messages.common.back}`}
              variant="link"
              onPress={() => router.back()}
            />
            <Title>{messages.bookings.title}</Title>
            <ErrorText message={failed ? messages.errors.network : null} />
            {!loading && rows.length === 0 && <Subtitle>{messages.bookings.none}</Subtitle>}
          </View>
        }
        renderItem={({ item }) => (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              {item.court} · {day(item.start)}
            </Text>
            <Text style={styles.cardMeta}>
              {time(item.start)}–{time(item.end)} · {formatPaise(item.final_paise, locale)} ·{' '}
              {messages.bookings.status[item.status]}
            </Text>
            {item.token && (
              <View style={styles.qr}>
                <QrCode value={item.token} size={220} label={messages.checkout.qrAlt} />
              </View>
            )}
            {item.qr_secret && (
              <Text
                style={styles.code}
                accessibilityLabel={`${messages.checkout.checkinCode} ${item.qr_secret}`}
              >
                {item.qr_secret}
              </Text>
            )}
          </View>
        )}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  list: { padding: spacing.lg, gap: spacing.md },
  header: { gap: spacing.sm, alignItems: 'flex-start' },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardTitle: { fontFamily: fonts.heading, fontSize: fontSize.md, color: colors.foreground },
  cardMeta: { fontFamily: fonts.body, fontSize: fontSize.sm, color: colors.mutedForeground },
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
