import {
  colors,
  dataErrorCode,
  fontSize,
  formatMessage,
  radius,
  spacing,
  toLocalDateTime,
  type AttendanceStatus,
  type RosterRow,
} from '@arena/shared';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PrimaryButton, Subtitle, Title } from '@/components/ui';
import { fonts } from '@/lib/fonts';
import { useI18n } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';

// Replaced by the venue's timezone once loaded.
const DEFAULT_TIME_ZONE = 'Asia/Kolkata';
type Session = { batchId: string; name: string; times: string; roster: RosterRow[] };

async function loadSessions(userId: string, locale: 'hi' | 'en') {
  const venue = await supabase.from('venues').select('timezone').limit(1).maybeSingle();
  const now = toLocalDateTime(new Date(), venue.data?.timezone ?? DEFAULT_TIME_ZONE);
  const [batches, schedules] = await Promise.all([
    supabase
      .from('batches')
      .select('id, name_en, name_hi')
      .eq('coach_id', userId)
      .eq('is_active', true),
    supabase
      .from('batch_schedule')
      .select('batch_id, start_time, end_time')
      .eq('day_of_week', now.dayOfWeek),
  ]);
  const sessions: Session[] = [];
  for (const b of batches.data ?? []) {
    const slots = (schedules.data ?? []).filter((s) => s.batch_id === b.id);
    if (slots.length === 0) continue;
    const roster = await supabase.rpc('coach_roster', { _batch_id: b.id, _session_date: now.date });
    sessions.push({
      batchId: b.id,
      name: locale === 'hi' ? b.name_hi : b.name_en,
      times: slots.map((s) => `${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}`).join(', '),
      roster: roster.data ?? [],
    });
  }
  return { sessions, date: now.date };
}

/** Coach mode (README §11.3): today's batches → roster → attendance; scan the child's QR. */
export default function CoachScreen() {
  const { locale, messages } = useI18n();
  const t = messages.coach;
  const a = messages.academy;
  const { profile } = useSession();
  const router = useRouter();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [date, setDate] = useState('');
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const lastScan = useRef<string | null>(null);
  const userId = profile?.userId;
  const isCoach = Boolean(profile?.roles.includes('coach'));

  useEffect(() => {
    if (!userId || !isCoach) return;
    let active = true;
    loadSessions(userId, locale).then((result) => {
      if (!active) return;
      setSessions(result.sessions);
      setDate(result.date);
    });
    return () => {
      active = false;
    };
  }, [userId, isCoach, locale, reloadKey]);

  async function mark(enrolmentId: string, status: AttendanceStatus) {
    const { error } = await supabase.rpc('mark_attendance', {
      _enrolment_id: enrolmentId,
      _session_date: date,
      _status: status,
    });
    if (error) setBanner({ ok: false, text: messages.errors[dataErrorCode(error)] });
    setReloadKey((k) => k + 1);
  }

  async function onScanned(token: string) {
    if (lastScan.current === token) return;
    lastScan.current = token;
    setScanning(false);
    const { data, error } = await supabase.rpc('scan_child_token', { _token: token });
    const row = data?.[0];
    setBanner(
      error || !row
        ? { ok: false, text: messages.errors[dataErrorCode(error)] }
        : { ok: true, text: formatMessage(t.scanned, { name: row.child_name }) },
    );
    setReloadKey((k) => k + 1);
  }

  const back = (
    <PrimaryButton
      title={`← ${messages.common.back}`}
      variant="link"
      onPress={() => router.back()}
    />
  );

  if (!isCoach) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.padded}>
          {back}
          <Subtitle>{t.forbidden}</Subtitle>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.padded}>
        {back}
        <Title>{t.title}</Title>
        {scanning && permission?.granted && (
          <View style={styles.cameraBox}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => void onScanned(data)}
            />
          </View>
        )}
        {permission && !permission.granted ? (
          <PrimaryButton
            title={messages.staff.grantCamera}
            onPress={() => void requestPermission()}
          />
        ) : (
          <PrimaryButton
            title={scanning ? messages.staff.stopScan : t.scanChild}
            onPress={() => {
              lastScan.current = null;
              setScanning((s) => !s);
            }}
          />
        )}
        {banner && (
          <View style={[styles.banner, banner.ok ? styles.bannerOk : styles.bannerBad]}>
            <Text style={[styles.bannerText, !banner.ok && styles.light]}>{banner.text}</Text>
          </View>
        )}
        {sessions.length === 0 && <Subtitle>{t.noSessions}</Subtitle>}
        {sessions.map((s) => (
          <View key={s.batchId} style={styles.card}>
            <Text style={styles.cardTitle}>
              {s.name} · {s.times}
            </Text>
            {s.roster.map((child) => (
              <View key={child.enrolment_id} style={styles.child}>
                <Text style={styles.childName}>
                  {child.child_name} · {formatMessage(a.age, { age: child.age })}
                </Text>
                {child.medical_notes && (
                  <Text style={styles.medical}>
                    {t.medical}: {child.medical_notes}
                  </Text>
                )}
                <View style={styles.row}>
                  {(['present', 'late', 'absent'] as const).map((status) => (
                    <Pressable
                      key={status}
                      accessibilityRole="button"
                      accessibilityState={{ selected: child.status === status }}
                      onPress={() => void mark(child.enrolment_id, status)}
                      style={[styles.chip, child.status === status && styles.chipOn]}
                    >
                      <Text style={styles.chipText}>{a.attendanceStatus[status]}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ))}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  padded: { padding: spacing.lg, gap: spacing.md },
  cameraBox: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  banner: { borderRadius: radius.md, padding: spacing.md },
  bannerOk: { backgroundColor: colors.cta },
  bannerBad: { backgroundColor: colors.dangerText },
  bannerText: { fontFamily: fonts.heading, fontSize: fontSize.lg, color: colors.ctaForeground },
  light: { color: '#FFFFFF' },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.md,
  },
  cardTitle: { fontFamily: fonts.heading, fontSize: fontSize.md, color: colors.foreground },
  child: {
    gap: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
  },
  childName: { fontFamily: fonts.bodySemiBold, fontSize: fontSize.md, color: colors.foreground },
  medical: { fontFamily: fonts.body, fontSize: fontSize.sm, color: colors.dangerText },
  row: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipOn: { backgroundColor: colors.cta, borderColor: colors.cta },
  chipText: { fontFamily: fonts.bodySemiBold, fontSize: fontSize.md, color: colors.foreground },
});
