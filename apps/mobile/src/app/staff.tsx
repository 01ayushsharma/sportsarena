import {
  colors,
  dataErrorCode,
  fontSize,
  formatMessage,
  isMemberPassToken,
  minutesToTime,
  queuedScanSchema,
  radius,
  spacing,
  toLocalDateTime,
  type CheckInOutcome,
  type CounterBooking,
  type QueuedScan,
} from '@arena/shared';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PrimaryButton, Subtitle, Title } from '@/components/ui';
import { fonts } from '@/lib/fonts';
import { useI18n } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';

const QUEUE_KEY = 'arena.staff.scanQueue';
// Replaced by the venue's timezone once loaded.
const DEFAULT_TIME_ZONE = 'Asia/Kolkata';

type Banner = { ok: boolean; title: string; detail?: string };

function readQueue(): QueuedScan[] {
  try {
    const parsed = queuedScanSchema
      .array()
      .safeParse(JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]'));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: QueuedScan[]) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
}

/** PostgREST reports fetch failures as an error without a SQLSTATE code. */
function isNetworkError(error: { code?: string } | null): boolean {
  return error !== null && !error.code;
}

/** Staff mode (README §11.2): scan QR (with offline queue), search, manual check-in, no-show. */
export default function StaffScreen() {
  const { locale, messages } = useI18n();
  const t = messages.staff;
  const { profile } = useSession();
  const router = useRouter();
  const isStaff = Boolean(profile?.roles.some((r) => r === 'staff' || r === 'admin'));

  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [queued, setQueued] = useState(() => readQueue().length);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<CounterBooking[]>([]);
  const [courts, setCourts] = useState<Record<string, string>>({});
  const [timeZone, setTimeZone] = useState(DEFAULT_TIME_ZONE);
  const [busy, setBusy] = useState(false);
  const lastScan = useRef<string | null>(null);

  const time = useCallback(
    (iso: string | null) =>
      iso ? minutesToTime(toLocalDateTime(new Date(iso), timeZone).minutes) : '',
    [timeZone],
  );

  const describe = useCallback(
    (o: CheckInOutcome): Banner => ({
      ok: o.result === 'checked_in',
      title: t.results[o.result],
      detail: o.resource_id
        ? `${o.customer_name ?? ''} · ${courts[o.resource_id] ?? ''} · ${time(o.starts_at)}`
        : undefined,
    }),
    [courts, t.results, time],
  );

  const search = useCallback(
    async (q: string) => {
      const { data, error } = await supabase.rpc('find_checkin_bookings', { _query: q });
      if (error) {
        setBanner({ ok: false, title: messages.errors[dataErrorCode(error)] });
        return;
      }
      setRows(data ?? []);
    },
    [messages.errors],
  );

  /** Returns false when the device is offline (the scan stays queued). */
  const submit = useCallback(
    async (scan: QueuedScan, replay: boolean) => {
      const { data, error } = await supabase.rpc('verify_checkin_token', {
        _token: scan.token,
        _scanned_at: replay ? scan.scannedAt : null,
      });
      if (isNetworkError(error)) return false;
      const outcome = data?.[0];
      setBanner(
        error || !outcome
          ? { ok: false, title: messages.errors[dataErrorCode(error)] }
          : describe(outcome),
      );
      return true;
    },
    [describe, messages.errors],
  );

  const flush = useCallback(async () => {
    const pending = readQueue();
    if (pending.length === 0) return;
    const remaining: QueuedScan[] = [];
    for (const [i, scan] of pending.entries()) {
      if (!(await submit(scan, true))) {
        remaining.push(...pending.slice(i));
        break;
      }
    }
    writeQueue(remaining);
    setQueued(remaining.length);
    await search(query);
  }, [query, search, submit]);

  useEffect(() => {
    if (!isStaff) return;
    let active = true;
    Promise.all([
      supabase.from('resources').select('id, name_en, name_hi'),
      supabase.rpc('find_checkin_bookings', { _query: '' }),
      supabase.from('venues').select('timezone').limit(1).maybeSingle(),
    ]).then(([courtResult, bookingResult, venueResult]) => {
      if (!active) return;
      setCourts(
        Object.fromEntries(
          (courtResult.data ?? []).map((c) => [c.id, locale === 'hi' ? c.name_hi : c.name_en]),
        ),
      );
      setRows(bookingResult.data ?? []);
      if (venueResult.data) setTimeZone(venueResult.data.timezone);
    });
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void flush();
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [flush, isStaff, locale]);

  async function onScanned(token: string) {
    // The camera reports the same code many times per second.
    if (lastScan.current === token) return;
    lastScan.current = token;
    setScanning(false);
    setBusy(true);
    if (isMemberPassToken(token)) {
      // Member passes expire within a minute: checked live, never queued.
      const { data, error } = await supabase.rpc('verify_member_pass', { _token: token });
      const row = data?.[0];
      setBanner(
        error || !row
          ? { ok: false, title: messages.errors[dataErrorCode(error)] }
          : {
              ok: row.valid,
              title: row.valid ? t.memberValid : t.memberInvalid,
              detail: formatMessage(t.memberDetail, {
                name: row.full_name ?? '',
                plan: (locale === 'hi' ? row.plan_hi : row.plan_en) ?? '-',
                date: row.end_date ?? '-',
              }),
            },
      );
      setBusy(false);
      return;
    }
    const scan = { token, scannedAt: new Date().toISOString() };
    if (!(await submit(scan, false))) {
      const queue = [...readQueue(), scan];
      writeQueue(queue);
      setQueued(queue.length);
      setBanner({ ok: false, title: formatMessage(t.queued, { count: queue.length }) });
    } else {
      await search(query);
    }
    setBusy(false);
  }

  async function checkIn(row: CounterBooking) {
    setBusy(true);
    const { data, error } = await supabase.rpc('check_in_booking', { _booking_id: row.booking_id });
    const outcome = data?.[0];
    setBanner(
      error || !outcome
        ? { ok: false, title: messages.errors[dataErrorCode(error)] }
        : describe(outcome),
    );
    await search(query);
    setBusy(false);
  }

  function noShow(row: CounterBooking) {
    Alert.alert(t.noShowButton, formatMessage(t.noShowConfirm, { name: row.customer_name ?? '' }), [
      { text: messages.common.cancel, style: 'cancel' },
      {
        text: t.noShowButton,
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          const { data, error } = await supabase.rpc('mark_no_show', {
            _booking_id: row.booking_id,
          });
          setBanner(
            error
              ? { ok: false, title: messages.errors[dataErrorCode(error)] }
              : { ok: true, title: data === 'restricted' ? t.noShowRestricted : t.noShowDone },
          );
          await search(query);
          setBusy(false);
        },
      },
    ]);
  }

  if (!isStaff) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.padded}>
          <Subtitle>{t.forbidden}</Subtitle>
          <PrimaryButton
            title={`← ${messages.common.back}`}
            variant="link"
            onPress={() => router.back()}
          />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <FlatList
        contentContainerStyle={styles.padded}
        data={rows}
        keyExtractor={(r) => r.booking_id}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={styles.header}>
            <PrimaryButton
              title={`← ${messages.common.back}`}
              variant="link"
              onPress={() => router.back()}
            />
            <Title>{t.checkIn}</Title>

            {scanning && permission?.granted ? (
              <View style={styles.cameraBox}>
                <CameraView
                  style={StyleSheet.absoluteFill}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={({ data }) => void onScanned(data)}
                />
              </View>
            ) : null}

            {permission && !permission.granted ? (
              <>
                <Subtitle>{t.cameraPermission}</Subtitle>
                <PrimaryButton title={t.grantCamera} onPress={() => void requestPermission()} />
              </>
            ) : (
              <PrimaryButton
                title={scanning ? t.stopScan : banner ? t.scanAgain : t.scan}
                loading={busy}
                onPress={() => {
                  lastScan.current = null;
                  setScanning((s) => !s);
                }}
              />
            )}

            {banner && (
              <View
                accessibilityRole="alert"
                style={[styles.banner, banner.ok ? styles.bannerOk : styles.bannerBad]}
              >
                <Text style={[styles.bannerTitle, !banner.ok && styles.bannerTextLight]}>
                  {banner.title}
                </Text>
                {banner.detail && (
                  <Text style={[styles.bannerDetail, !banner.ok && styles.bannerTextLight]}>
                    {banner.detail}
                  </Text>
                )}
              </View>
            )}

            {queued > 0 && (
              <View style={styles.row}>
                <Subtitle>{formatMessage(t.queued, { count: queued })}</Subtitle>
                <PrimaryButton title={t.syncNow} variant="outline" onPress={() => void flush()} />
              </View>
            )}

            <View style={styles.row}>
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder={t.search}
                accessibilityLabel={t.search}
                placeholderTextColor={colors.mutedForeground}
                returnKeyType="search"
                onSubmitEditing={() => void search(query)}
                style={styles.input}
                maxLength={80}
              />
              <PrimaryButton
                title={t.searchButton}
                variant="outline"
                onPress={() => void search(query)}
              />
            </View>
            {rows.length === 0 && <Subtitle>{t.noResults}</Subtitle>}
          </View>
        }
        renderItem={({ item }) => (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              {time(item.starts_at)}–{time(item.ends_at)} · {courts[item.resource_id] ?? ''}
            </Text>
            <Text style={styles.cardMeta}>
              {item.customer_name ?? ''} {item.customer_phone ?? ''} ·{' '}
              {messages.bookings.status[item.status]}
            </Text>
            {item.status === 'confirmed' && (
              <View style={styles.row}>
                <ActionButton
                  label={t.checkInButton}
                  onPress={() => void checkIn(item)}
                  disabled={busy}
                />
                {new Date(item.starts_at) <= new Date() && (
                  <ActionButton
                    label={t.noShowButton}
                    onPress={() => noShow(item)}
                    disabled={busy}
                    subtle
                  />
                )}
              </View>
            )}
          </View>
        )}
      />
    </SafeAreaView>
  );
}

function ActionButton({
  label,
  onPress,
  disabled,
  subtle = false,
}: {
  label: string;
  onPress: () => void;
  disabled: boolean;
  subtle?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        subtle && styles.actionSubtle,
        pressed && styles.pressed,
      ]}
    >
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  padded: { padding: spacing.lg, gap: spacing.md },
  header: { gap: spacing.md },
  cameraBox: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  banner: { borderRadius: radius.md, padding: spacing.md, gap: spacing.xs },
  bannerOk: { backgroundColor: colors.cta },
  bannerBad: { backgroundColor: colors.dangerText },
  bannerTitle: { fontFamily: fonts.heading, fontSize: fontSize.lg, color: colors.ctaForeground },
  bannerDetail: { fontFamily: fonts.body, fontSize: fontSize.md, color: colors.ctaForeground },
  bannerTextLight: { color: '#FFFFFF' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  input: {
    flex: 1,
    minWidth: 160,
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontFamily: fonts.body,
    fontSize: fontSize.md,
    color: colors.foreground,
  },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardTitle: { fontFamily: fonts.bodySemiBold, fontSize: fontSize.md, color: colors.foreground },
  cardMeta: { fontFamily: fonts.body, fontSize: fontSize.sm, color: colors.mutedForeground },
  action: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.cta,
  },
  actionSubtle: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border },
  actionText: {
    fontFamily: fonts.bodySemiBold,
    fontSize: fontSize.md,
    color: colors.ctaForeground,
  },
  pressed: { opacity: 0.7 },
});
