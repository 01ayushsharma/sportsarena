import {
  addDays,
  formatMessage,
  formatPaise,
  minutesToTime,
  parseBenefit,
  planBenefitLines,
  timeToMinutes,
  toLocalDateTime,
  weekdayName,
  LOCALE_TAGS,
  type Locale,
  type Messages,
} from '@arena/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { ActionForm } from '@/components/admin/action-form';
import { Hidden, SelectField, TextField } from '@/components/admin/fields';
import { SiteHeader } from '@/components/site-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getCurrentProfile } from '@/lib/auth';
import { getSettingInt, getWalletBalance } from '@/lib/booking';
import { getVenue, listCourts, listOperatingHours, listSports } from '@/lib/catalogue';
import { formatDayLabel } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import {
  includedMinutesUsed,
  listMyMemberships,
  listMyRecurringSlots,
  listPlans,
  membershipOn,
  type PlanRow,
} from '@/lib/membership';
import { addRecurringSlot, freezeMembership, stopRecurringSlot } from '@/lib/membership-actions';
import { localizedPath, loginPathFor } from '@/lib/routes';
import { BuyPlanButtons } from './buy-buttons';
import { MemberPass } from './member-pass';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.membership.metaTitle };
}

export default async function MembershipPage() {
  const { locale, messages } = await getI18n();
  return (
    <div className="flex flex-1 flex-col">
      <SiteHeader locale={locale} messages={messages} />
      <main className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-6">
        <h1 className="text-2xl">{messages.membership.title}</h1>
        <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
          <Membership locale={locale} />
        </Suspense>
      </main>
    </div>
  );
}

async function Membership({ locale }: { locale: Locale }) {
  const { messages } = await getI18n();
  const t = messages.membership;
  const [plans, profile, venue, memberWindow, otherWindow, memberHours, sports] = await Promise.all(
    [
      listPlans(),
      getCurrentProfile(),
      getVenue(),
      getSettingInt('booking.window_days.member'),
      getSettingInt('booking.window_days.non_member'),
      getSettingInt('booking.max_hours_per_day.member'),
      listSports(),
    ],
  );
  const activePlans = plans.filter((p) => p.is_active);
  const name = (row: { name_en: string; name_hi: string }) =>
    locale === 'hi' ? row.name_hi : row.name_en;
  const sportName = new Map(sports.map((s) => [s.id, name(s)]));
  const today = toLocalDateTime(new Date(), venue.timezone).date;

  const memberships = profile ? await listMyMemberships(profile.id) : [];
  const current =
    membershipOn(memberships, today) ??
    memberships.find((m) => m.end_date && m.end_date >= today) ??
    null;
  const upcoming = memberships.find(
    (m) => current && m.id !== current.id && m.start_date && m.start_date > today,
  );
  const wallet = profile ? await getWalletBalance() : 0;

  return (
    <div className="grid gap-6">
      <p className="max-w-prose text-muted-foreground">
        {formatMessage(t.subtitle, {
          member: memberWindow,
          other: otherWindow,
          hours: memberHours,
        })}
      </p>

      {profile && current && (
        <CurrentMembership
          locale={locale}
          messages={messages}
          membership={current}
          plan={plans.find((p) => p.id === current.plan_id)}
          upcomingStart={upcoming?.start_date ?? null}
          userId={profile.id}
          today={today}
          name={name}
        />
      )}
      {profile && !current && <p className="font-medium">{t.none}</p>}

      <section className="grid gap-3">
        <h2 className="text-lg">{t.plans}</h2>
        {current && <p className="text-sm text-muted-foreground">{t.renewalNote}</p>}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {activePlans.map((plan) => (
            <Card key={plan.id}>
              <CardHeader>
                <CardTitle>{name(plan)}</CardTitle>
                <CardDescription className="text-2xl font-bold text-foreground">
                  {formatPaise(plan.price_paise, locale)}
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4">
                <ul className="grid gap-1 text-sm">
                  {planBenefitLines(plan, locale, t, sportName).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                {profile ? (
                  <BuyPlanButtons
                    planId={plan.id}
                    amountLabel={formatPaise(plan.price_paise, locale)}
                    canUseWallet={wallet >= plan.price_paise}
                    prefill={{ phone: profile.phone, name: profile.fullName }}
                    messages={{
                      membership: t,
                      checkout: messages.checkout,
                      errors: messages.errors,
                    }}
                  />
                ) : (
                  <Button asChild>
                    <Link href={loginPathFor(locale, localizedPath(locale, '/membership'))}>
                      {messages.home.ctaLogin}
                    </Link>
                  </Button>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}

async function CurrentMembership({
  locale,
  messages,
  membership,
  plan,
  upcomingStart,
  userId,
  today,
  name,
}: {
  locale: Locale;
  messages: Messages;
  membership: Awaited<ReturnType<typeof listMyMemberships>>[number];
  plan: PlanRow | undefined;
  upcomingStart: string | null;
  userId: string;
  today: string;
  name: (row: { name_en: string; name_hi: string }) => string;
}) {
  const t = messages.membership;
  const benefit = plan ? parseBenefit(plan.benefit_type, plan.benefit_config) : null;
  const used = benefit?.type === 'included_hours' ? await includedMinutesUsed(membership.id) : 0;
  const hoursLeft =
    benefit?.type === 'included_hours' ? Math.max(0, benefit.hours * 60 - used) / 60 : null;
  const freezeLeft = plan ? plan.max_freeze_days - membership.frozen_days_used : 0;
  const pauseActive = membership.freeze_until !== null && membership.freeze_until >= today;
  const pausedToday =
    membership.freeze_from !== null && membership.freeze_from <= today && !!pauseActive;
  const validToday =
    membership.start_date !== null &&
    membership.start_date <= today &&
    (membership.end_date ?? '') >= today &&
    !pausedToday;
  const passSeconds = validToday ? await getSettingInt('membership.pass_seconds') : 0;
  const [courts, allHours, slots, sports] = await Promise.all([
    plan?.allows_recurring ? listCourts() : Promise.resolve([]),
    plan?.allows_recurring ? listOperatingHours() : Promise.resolve([]),
    plan?.allows_recurring ? listMyRecurringSlots(userId) : Promise.resolve([]),
    plan?.allows_recurring ? listSports() : Promise.resolve([]),
  ]);
  // Recurring slots only on court/table sports the plan covers (pool seats are sold per session).
  const covered = new Set(
    sports
      .filter(
        (s) => s.booking_mode === 'exclusive' && (!plan?.sports || plan.sports.includes(s.id)),
      )
      .map((s) => s.id),
  );
  const activeCourts = courts.filter((c) => c.is_active && covered.has(c.sport_id));
  const hours = allHours.filter((h) => covered.has(h.sport_id));
  const courtName = new Map(activeCourts.map((c) => [c.id, name(c)]));
  // Start-time options from the widest opening hours of the plan's sports.
  const open = Math.min(...hours.map((h) => timeToMinutes(h.open_time)), 24 * 60);
  const close = Math.max(...hours.map((h) => timeToMinutes(h.close_time)), 0);
  const startOptions = [];
  for (let m = open; m + 60 <= close; m += 60) {
    startOptions.push({ value: minutesToTime(m), label: minutesToTime(m) });
  }
  const dayOptions = Array.from({ length: 7 }, (_, d) => ({
    value: String(d),
    label: weekdayName(d, LOCALE_TAGS[locale]),
  }));
  const formLabels = {
    submitLabel: t.freeze,
    savedLabel: messages.admin.saved,
    errors: messages.errors,
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {t.current}: {plan ? name(plan) : ''}
        </CardTitle>
        <CardDescription>
          {formatMessage(t.validRange, {
            from: formatDayLabel(membership.start_date!, locale),
            to: formatDayLabel(membership.end_date!, locale),
          })}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {validToday && <MemberPass refreshSeconds={passSeconds} messages={t} />}
        {hoursLeft !== null && (
          <p className="text-lg font-semibold">
            {formatMessage(t.hoursLeft, {
              hours: Number.isInteger(hoursLeft) ? hoursLeft : hoursLeft.toFixed(1),
            })}
          </p>
        )}
        {pauseActive && (
          <p className="text-sm">
            {formatMessage(t.paused, {
              from: formatDayLabel(membership.freeze_from!, locale),
              to: formatDayLabel(membership.freeze_until!, locale),
            })}
          </p>
        )}
        {upcomingStart && (
          <p className="text-sm text-muted-foreground">
            {formatMessage(t.upcoming, { date: formatDayLabel(upcomingStart, locale) })}
          </p>
        )}

        {freezeLeft > 0 && !pauseActive && (
          <div className="grid gap-2 border-t pt-4">
            <h3 className="font-semibold">{t.freezeTitle}</h3>
            <p className="text-sm text-muted-foreground">
              {formatMessage(t.freezeHint, { days: freezeLeft })}
            </p>
            <ActionForm action={freezeMembership} {...formLabels}>
              <Hidden name="membershipId" value={membership.id} />
              <TextField
                label={t.freezeFrom}
                name="from"
                type="date"
                defaultValue={addDays(today, 1)}
              />
              <TextField
                label={t.freezeDays}
                name="days"
                type="number"
                min={1}
                max={freezeLeft}
                defaultValue={Math.min(7, freezeLeft)}
                className="w-24"
              />
            </ActionForm>
          </div>
        )}

        {plan?.allows_recurring && (
          <div className="grid gap-2 border-t pt-4">
            <h3 className="font-semibold">{t.recurringTitle}</h3>
            <p className="text-sm text-muted-foreground">{t.recurringHint}</p>
            {slots.length === 0 && <p className="text-sm">{t.recurringNone}</p>}
            {slots.map((slot) => (
              <ActionForm
                key={slot.id}
                action={stopRecurringSlot}
                submitLabel={t.stopRecurring}
                savedLabel={messages.admin.saved}
                errors={messages.errors}
                variant="outline"
              >
                <Hidden name="id" value={slot.id} />
                <span className="text-sm">
                  {formatMessage(t.recurringItem, {
                    day: weekdayName(slot.day_of_week, LOCALE_TAGS[locale]),
                    from: slot.start_time.slice(0, 5),
                    to: slot.end_time.slice(0, 5),
                    court: courtName.get(slot.resource_id) ?? '',
                  })}
                </span>
              </ActionForm>
            ))}
            {startOptions.length > 0 && (
              <ActionForm
                action={addRecurringSlot}
                submitLabel={t.addRecurring}
                savedLabel={messages.admin.saved}
                errors={messages.errors}
              >
                <SelectField
                  label={t.court}
                  name="resourceId"
                  options={activeCourts.map((c) => ({ value: c.id, label: name(c) }))}
                />
                <SelectField label={t.day} name="dayOfWeek" options={dayOptions} />
                <SelectField
                  label={t.start}
                  name="startTime"
                  options={startOptions}
                  defaultValue="07:00"
                />
                <SelectField
                  label={t.hours}
                  name="hours"
                  options={[1, 2, 3].map((h) => ({ value: String(h), label: String(h) }))}
                />
              </ActionForm>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
