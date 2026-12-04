import {
  addDays,
  colors,
  combineSlots,
  dataErrorCode,
  fontSize,
  formatMessage,
  formatPaise,
  radius,
  spacing,
  toLocalDateTime,
  type AvailabilitySlot,
  type Database,
  type ErrorCode,
  type SessionSlot,
} from '@arena/shared';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ErrorText, PrimaryButton, Subtitle, Title } from '@/components/ui';
import { DEFAULT_TIME_ZONE, formatClock, settingInt, shortDayLabel } from '@/lib/booking';
import { fonts } from '@/lib/fonts';
import { useI18n } from '@/lib/locale';
import { useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';

type Sport = Database['public']['Tables']['sports']['Row'];
type Court = Database['public']['Tables']['resources']['Row'];
type Catalogue = {
  sports: Sport[];
  courts: Court[];
  timeZone: string;
  today: string;
  windowDays: number;
};
type Selection = { resourceId: string; starts: string[] };

async function fetchCatalogue(userId: string): Promise<Catalogue | null> {
  const [sports, courts, venue, member] = await Promise.all([
    supabase.from('sports').select('*').eq('is_active', true).order('sort_order'),
    supabase.from('resources').select('*').eq('is_active', true).order('sort_order'),
    supabase.from('venues').select('timezone').limit(1).maybeSingle(),
    supabase.rpc('is_member', { _user_id: userId }),
  ]);
  if (sports.error || courts.error) return null;
  const windowDays = await settingInt(
    member.data ? 'booking.window_days.member' : 'booking.window_days.non_member',
  );
  const timeZone = venue.data?.timezone ?? DEFAULT_TIME_ZONE;
  return {
    sports: sports.data,
    courts: courts.data,
    timeZone,
    today: toLocalDateTime(new Date(), timeZone).date,
    windowDays: windowDays ?? 0,
  };
}

/** Customer booking (README §11.1): sport → date → slots or pool session → checkout. */
export default function BookScreen() {
  const { locale, messages } = useI18n();
  const t = messages.book;
  const router = useRouter();
  const { profile } = useSession();
  const userId = profile?.userId;
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [failed, setFailed] = useState(false);
  const [sportId, setSportId] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [slots, setSlots] = useState<AvailabilitySlot[]>([]);
  const [sessions, setSessions] = useState<SessionSlot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [seats, setSeats] = useState(1);
  const [declared, setDeclared] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetchCatalogue(userId).then((result) => {
      if (!active) return;
      setCatalogue(result);
      setFailed(result === null);
    });
    return () => {
      active = false;
    };
  }, [userId]);

  const sport = catalogue?.sports.find((s) => s.id === sportId) ?? catalogue?.sports[0];
  const day = date ?? catalogue?.today ?? null;
  const isCapacity = sport?.booking_mode === 'capacity';

  useEffect(() => {
    if (!sport || !day) return;
    let active = true;
    const load = isCapacity
      ? supabase.rpc('get_session_availability', { _sport_id: sport.id, _date: day })
      : supabase.rpc('get_availability', { _sport_id: sport.id, _date: day });
    load.then(({ data, error: loadError }) => {
      if (!active) return;
      if (isCapacity) setSessions((data ?? []) as SessionSlot[]);
      else setSlots((data ?? []) as AvailabilitySlot[]);
      setFailed(loadError !== null);
      setLoadingSlots(false);
    });
    // Any hold/booking/block on this day bumps slot_events (no customer data).
    const channel = supabase
      .channel(`slots:${day}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'slot_events', filter: `day=eq.${day}` },
        () => setReloadKey((k) => k + 1),
      )
      .subscribe();
    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [sport, day, isCapacity, reloadKey]);

  function choose(next: { sport?: string; date?: string }) {
    if (next.sport) setSportId(next.sport);
    if (next.date) setDate(next.date);
    setSelection(null);
    setSessionId(null);
    setSeats(1);
    setError(null);
    setLoadingSlots(true);
  }

  function toggle(slot: AvailabilitySlot) {
    setError(null);
    setSelection((current) => {
      if (!current || current.resourceId !== slot.resource_id) {
        return { resourceId: slot.resource_id, starts: [slot.starts_at] };
      }
      const starts = current.starts.includes(slot.starts_at)
        ? current.starts.filter((s) => s !== slot.starts_at)
        : [...current.starts, slot.starts_at];
      return starts.length ? { ...current, starts } : null;
    });
  }

  async function hold(request: () => PromiseLike<{ data: unknown; error: unknown }>) {
    setPending(true);
    setError(null);
    const { data, error: holdError } = await request();
    setPending(false);
    const bookingId = (data as { booking_id: string }[] | null)?.[0]?.booking_id;
    if (holdError || !bookingId) {
      const code = dataErrorCode(holdError);
      setError(code);
      if (code === 'slot_unavailable' || code === 'session_full') {
        setSelection(null);
        setReloadKey((k) => k + 1);
      }
      return;
    }
    router.push({ pathname: '/checkout/[id]', params: { id: bookingId } });
  }

  if (!catalogue || !sport || !day) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.content}>
          <PrimaryButton
            title={`← ${messages.common.back}`}
            variant="link"
            onPress={() => router.back()}
          />
          <ErrorText message={failed ? messages.errors.network : null} />
          {catalogue && !sport && <Subtitle>{t.closed}</Subtitle>}
        </View>
      </SafeAreaView>
    );
  }

  const name = (row: { name_en: string; name_hi: string }) =>
    locale === 'hi' ? row.name_hi : row.name_en;
  const tz = catalogue.timeZone;
  const days = Array.from({ length: catalogue.windowDays + 1 }, (_, i) =>
    addDays(catalogue.today, i),
  );
  const courts = catalogue.courts.filter((c) => c.sport_id === sport.id);
  const combined = selection ? combineSlots(slots, selection.resourceId, selection.starts) : null;
  const selectedCourt = courts.find((c) => c.id === selection?.resourceId);
  const session = sessions.find((s) => s.session_id === sessionId);

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <PrimaryButton
          title={`← ${messages.common.back}`}
          variant="link"
          onPress={() => router.back()}
        />
        <Title>{t.title}</Title>
        <Subtitle>{t.subtitle}</Subtitle>

        {catalogue.sports.length > 1 && (
          <ScrollView
            horizontal
            contentContainerStyle={styles.chips}
            showsHorizontalScrollIndicator={false}
          >
            {catalogue.sports.map((s) => (
              <Chip
                key={s.id}
                label={name(s)}
                selected={s.id === sport.id}
                onPress={() => choose({ sport: s.id })}
              />
            ))}
          </ScrollView>
        )}

        <ScrollView
          horizontal
          contentContainerStyle={styles.chips}
          showsHorizontalScrollIndicator={false}
        >
          {days.map((d, i) => (
            <Chip
              key={d}
              label={i === 0 ? t.today : i === 1 ? t.tomorrow : shortDayLabel(d, locale)}
              selected={d === day}
              onPress={() => choose({ date: d })}
            />
          ))}
        </ScrollView>
        <Text style={styles.note}>
          {formatMessage(t.windowNote, { days: catalogue.windowDays })}
        </Text>
        <ErrorText message={failed ? messages.errors.network : null} />

        {isCapacity ? (
          <View style={styles.section}>
            <Text style={styles.heading}>{t.sessionsTitle}</Text>
            {!loadingSlots && sessions.length === 0 && <Subtitle>{t.closed}</Subtitle>}
            {sessions.map((s) => {
              const selected = s.session_id === sessionId;
              return (
                <Pressable
                  key={s.session_id}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled: !s.bookable }}
                  disabled={!s.bookable}
                  onPress={() => {
                    setSessionId(s.session_id);
                    setSeats(1);
                    setError(null);
                  }}
                  style={[
                    styles.card,
                    selected && styles.cardSelected,
                    !s.bookable && styles.disabled,
                  ]}
                >
                  <Text style={[styles.cardTitle, selected && styles.selectedText]}>
                    {formatClock(s.starts_at, tz)}–{formatClock(s.ends_at, tz)} ·{' '}
                    {t.audiences[s.audience]}
                  </Text>
                  <Text style={[styles.cardMeta, selected && styles.selectedText]}>
                    {s.price_paise !== null
                      ? formatMessage(t.perPerson, { amount: formatPaise(s.price_paise, locale) })
                      : ''}
                    {' · '}
                    {s.seats_left > 0
                      ? formatMessage(t.spotsLeft, { count: s.seats_left })
                      : t.sessionFull}
                  </Text>
                </Pressable>
              );
            })}
            {session && (
              <View style={styles.card}>
                <View style={styles.row}>
                  <Text style={styles.cardTitle}>{t.people}</Text>
                  <View style={styles.row}>
                    <Stepper
                      label="−"
                      accessibilityLabel={t.removePerson}
                      disabled={seats <= 1}
                      onPress={() => setSeats((n) => n - 1)}
                    />
                    <Text style={styles.count} accessibilityLiveRegion="polite">
                      {seats}
                    </Text>
                    <Stepper
                      label="+"
                      accessibilityLabel={t.addPerson}
                      disabled={seats >= Math.min(session.seats_left, 10)}
                      onPress={() => setSeats((n) => n + 1)}
                    />
                  </View>
                </View>
                <Text style={styles.cardTitle}>
                  {t.total}: {formatPaise((session.price_paise ?? 0) * seats, locale)}
                </Text>
                <View style={styles.row}>
                  <Text style={[styles.cardMeta, styles.flex]}>{t.declaration}</Text>
                  <Switch
                    value={declared}
                    onValueChange={setDeclared}
                    accessibilityLabel={t.declaration}
                  />
                </View>
                <ErrorText message={error ? messages.errors[error] : null} />
                <PrimaryButton
                  title={pending ? t.holding : t.continue}
                  loading={pending}
                  onPress={() => {
                    if (!declared) {
                      setError('declaration_required');
                      return;
                    }
                    void hold(() =>
                      supabase.rpc('hold_session_seats', {
                        _session_id: session.session_id,
                        _seats: seats,
                        _declaration: declared,
                      }),
                    );
                  }}
                />
              </View>
            )}
          </View>
        ) : (
          <View style={styles.section}>
            {!loadingSlots && slots.length === 0 && <Subtitle>{t.closed}</Subtitle>}
            {courts.map((court) => {
              const courtSlots = slots.filter((s) => s.resource_id === court.id);
              if (courtSlots.length === 0) return null;
              return (
                <View key={court.id} style={styles.section}>
                  <Text style={styles.heading}>{name(court)}</Text>
                  <View style={styles.grid}>
                    {courtSlots.map((slot) => {
                      const selected =
                        selection?.resourceId === court.id &&
                        selection.starts.includes(slot.starts_at);
                      const status = slot.bookable ? t.free : t[slot.status];
                      return (
                        <Pressable
                          key={slot.starts_at}
                          accessibilityRole="button"
                          accessibilityState={{ selected, disabled: !slot.bookable }}
                          accessibilityLabel={`${name(court)} ${formatClock(slot.starts_at, tz)}, ${status}`}
                          disabled={!slot.bookable}
                          onPress={() => toggle(slot)}
                          style={[
                            styles.slot,
                            selected && styles.cardSelected,
                            !slot.bookable && styles.disabled,
                          ]}
                        >
                          <Text style={[styles.slotTime, selected && styles.selectedText]}>
                            {formatClock(slot.starts_at, tz)}
                          </Text>
                          <Text style={[styles.slotMeta, selected && styles.selectedText]}>
                            {slot.bookable && slot.price_paise !== null
                              ? formatPaise(slot.price_paise, locale)
                              : status}
                            {slot.bookable && slot.daypart === 'peak' ? ` · ${t.peak}` : ''}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {!isCapacity && selection && (
        <View style={styles.footer}>
          {combined ? (
            <>
              <Text style={styles.cardMeta}>
                {formatMessage(t.selected, {
                  count: combined.count,
                  court: selectedCourt ? name(selectedCourt) : '',
                  time: `${formatClock(combined.startsAt, tz)}–${formatClock(combined.endsAt, tz)}`,
                })}
              </Text>
              <Text style={styles.cardTitle}>
                {t.total}: {formatPaise(combined.pricePaise, locale)}
              </Text>
            </>
          ) : (
            <Text style={styles.warning}>{t.contiguousOnly}</Text>
          )}
          <ErrorText message={error ? messages.errors[error] : null} />
          {combined && (
            <PrimaryButton
              title={pending ? t.holding : t.continue}
              loading={pending}
              onPress={() =>
                void hold(() =>
                  supabase.rpc('hold_booking', {
                    _resource_id: combined.resourceId,
                    _starts_at: combined.startsAt,
                    _ends_at: combined.endsAt,
                  }),
                )
              }
            />
          )}
        </View>
      )}
    </SafeAreaView>
  );
}

function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.chip, selected && styles.cardSelected]}
    >
      <Text style={[styles.chipText, selected && styles.selectedText]}>{label}</Text>
    </Pressable>
  );
}

function Stepper({
  label,
  accessibilityLabel,
  disabled,
  onPress,
}: {
  label: string;
  accessibilityLabel: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.stepper, disabled && styles.disabled]}
    >
      <Text style={styles.cardTitle}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: 200 },
  chips: { gap: spacing.sm },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipText: { fontFamily: fonts.bodyMedium, fontSize: fontSize.sm, color: colors.foreground },
  note: { fontFamily: fonts.body, fontSize: fontSize.sm, color: colors.mutedForeground },
  section: { gap: spacing.sm },
  heading: { fontFamily: fonts.heading, fontSize: fontSize.md, color: colors.foreground },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  slot: {
    width: 92,
    minHeight: 52,
    justifyContent: 'center',
    padding: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  slotTime: { fontFamily: fonts.bodySemiBold, fontSize: fontSize.sm, color: colors.foreground },
  slotMeta: { fontFamily: fonts.body, fontSize: fontSize.sm, color: colors.mutedForeground },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  selectedText: { color: colors.primaryForeground },
  disabled: { opacity: 0.45 },
  cardTitle: { fontFamily: fonts.heading, fontSize: fontSize.md, color: colors.foreground },
  cardMeta: { fontFamily: fonts.body, fontSize: fontSize.sm, color: colors.mutedForeground },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  flex: { flex: 1 },
  count: { fontFamily: fonts.heading, fontSize: fontSize.lg, minWidth: 32, textAlign: 'center' },
  stepper: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: spacing.md,
    gap: spacing.xs,
    backgroundColor: colors.background,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  warning: { fontFamily: fonts.body, fontSize: fontSize.sm, color: colors.dangerText },
});
