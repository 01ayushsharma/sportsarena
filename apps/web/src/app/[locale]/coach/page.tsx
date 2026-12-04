import {
  ATTENDANCE_STATUSES,
  INCIDENT_SEVERITIES,
  formatMessage,
  toLocalDateTime,
  type Locale,
} from '@arena/shared';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { ActionForm } from '@/components/admin/action-form';
import { Hidden, SelectField, TextField } from '@/components/admin/fields';
import { SiteHeader } from '@/components/site-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getRoster, listBatches, listSchedules } from '@/lib/academy';
import { markAttendance, recordPickup, reportIncident } from '@/lib/academy-actions';
import { UnknownPickup } from './unknown-pickup';
import { getCurrentProfile } from '@/lib/auth';
import { getVenue } from '@/lib/catalogue';
import { formatTime } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { localizedPath, loginPathFor } from '@/lib/routes';
import { CoachScanner } from './coach-scanner';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.coach.metaTitle };
}

export default async function CoachPage() {
  const { locale, messages } = await getI18n();
  return (
    <div className="flex flex-1 flex-col">
      <SiteHeader locale={locale} messages={messages} />
      <main className="mx-auto grid w-full max-w-4xl gap-6 px-4 py-6">
        <h1 className="text-2xl">{messages.coach.title}</h1>
        <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
          <CoachMode locale={locale} />
        </Suspense>
      </main>
    </div>
  );
}

/** Coach mode (README §11.3): today's batches → roster → attendance, notes, pickup, incidents. */
async function CoachMode({ locale }: { locale: Locale }) {
  const { messages } = await getI18n();
  const t = messages.coach;
  const a = messages.academy;
  const profile = await getCurrentProfile();
  if (!profile) redirect(loginPathFor(locale, localizedPath(locale, '/coach')));
  const isAdmin = profile.roles.includes('admin');
  if (!profile.roles.includes('coach') && !isAdmin) {
    return (
      <p role="alert" className="text-destructive-text">
        {t.forbidden}
      </p>
    );
  }

  const [venue, batches, schedules] = await Promise.all([
    getVenue(),
    listBatches(),
    listSchedules(),
  ]);
  const now = toLocalDateTime(new Date(), venue.timezone);
  const todays = batches
    .filter((b) => b.is_active && (isAdmin || b.coach_id === profile.id))
    .map((b) => ({
      batch: b,
      sessions: schedules.filter((s) => s.batch_id === b.id && s.day_of_week === now.dayOfWeek),
    }))
    .filter((x) => x.sessions.length > 0);
  const rosters = await Promise.all(todays.map((x) => getRoster(x.batch.id, now.date)));
  const name = (row: { name_en: string; name_hi: string }) =>
    locale === 'hi' ? row.name_hi : row.name_en;
  const form = { savedLabel: messages.admin.saved, errors: messages.errors };

  return (
    <div className="grid gap-6">
      <CoachScanner messages={{ coach: t, staff: messages.staff, errors: messages.errors }} />
      {todays.length === 0 && <p className="text-muted-foreground">{t.noSessions}</p>}
      {todays.map(({ batch, sessions }, i) => (
        <Card key={batch.id}>
          <CardHeader>
            <CardTitle>{name(batch)}</CardTitle>
            <CardDescription>
              {sessions
                .map((s) => `${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}`)
                .join(', ')}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <h3 className="font-semibold">{t.roster}</h3>
            {rosters[i]!.map((child) => (
              <div key={child.enrolment_id} className="grid gap-3 rounded-lg border p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-semibold">
                    {child.child_name}{' '}
                    <span className="text-sm font-normal text-muted-foreground">
                      {formatMessage(a.age, { age: child.age })}
                    </span>
                  </p>
                  <p className="text-sm">
                    {t.emergency}:{' '}
                    <a href={`tel:${child.emergency_contact}`}>{child.emergency_contact}</a>
                  </p>
                </div>
                {child.medical_notes && (
                  <p className="rounded bg-muted p-2 text-sm">
                    <strong>{t.medical}:</strong> {child.medical_notes}
                  </p>
                )}
                <ActionForm action={markAttendance} submitLabel={messages.admin.save} {...form}>
                  <Hidden name="enrolmentId" value={child.enrolment_id} />
                  <Hidden name="date" value={now.date} />
                  <SelectField
                    label={a.attendance}
                    name="status"
                    defaultValue={child.status ?? 'present'}
                    options={ATTENDANCE_STATUSES.map((s) => ({
                      value: s,
                      label: a.attendanceStatus[s],
                    }))}
                  />
                  <TextField
                    label={t.note}
                    name="note"
                    required={false}
                    defaultValue={child.note}
                    className="min-w-48 flex-1"
                  />
                </ActionForm>
                {child.attendance_id &&
                  (child.status === 'present' || child.status === 'late') &&
                  (child.picked_up_at ? (
                    <p className="text-sm text-muted-foreground">
                      {formatMessage(t.pickupDone, {
                        name: child.pickup_name ?? '',
                        time: formatTime(new Date(child.picked_up_at), locale, venue.timezone),
                      })}
                    </p>
                  ) : (
                    <div className="grid gap-2">
                      <ActionForm
                        action={recordPickup}
                        submitLabel={messages.admin.save}
                        variant="outline"
                        {...form}
                      >
                        <Hidden name="attendanceId" value={child.attendance_id} />
                        <SelectField
                          label={t.pickup}
                          name="guardianId"
                          options={child.guardians.map((g) => ({
                            value: g.id,
                            label: `${g.name} (${g.relation}) · ${g.phone}`,
                          }))}
                        />
                      </ActionForm>
                      <UnknownPickup
                        attendanceId={child.attendance_id}
                        messages={{ coach: t, errors: messages.errors }}
                      />
                    </div>
                  ))}
                <details>
                  <summary className="cursor-pointer text-sm font-medium">{t.incident}</summary>
                  <ActionForm
                    action={reportIncident}
                    submitLabel={t.report}
                    variant="outline"
                    className="mt-2"
                    {...form}
                  >
                    <Hidden name="enrolmentId" value={child.enrolment_id} />
                    <TextField
                      label={t.incidentDescription}
                      name="description"
                      className="w-full"
                    />
                    <SelectField
                      label={t.severity}
                      name="severity"
                      options={INCIDENT_SEVERITIES.map((s) => ({
                        value: s,
                        label: t.severities[s],
                      }))}
                    />
                  </ActionForm>
                </details>
              </div>
            ))}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
