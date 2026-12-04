import {
  ageOn,
  formatMessage,
  formatPaise,
  GENDERS,
  LOCALE_TAGS,
  paiseToRupeesInput,
  toLocalDateTime,
  weekdayName,
  type Locale,
  type Messages,
} from '@arena/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import QRCode from 'qrcode';
import { Suspense } from 'react';
import { ActionForm } from '@/components/admin/action-form';
import { CheckboxField, Hidden, SelectField, TextField } from '@/components/admin/fields';
import { SiteHeader } from '@/components/site-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  getConsentVersion,
  issueChildToken,
  listAttendance,
  listBatches,
  listEnrolments,
  listGuardians,
  listInvoices,
  listMyChildren,
  listSchedules,
  type BatchRow,
  type ScheduleRow,
} from '@/lib/academy';
import {
  addChild,
  addGuardian,
  enrolChild,
  payFeeFromWallet,
  removeGuardian,
  stopEnrolment,
} from '@/lib/academy-actions';
import { getCurrentProfile } from '@/lib/auth';
import { getVenue } from '@/lib/catalogue';
import { formatDayLabel } from '@/lib/format';
import { getI18n } from '@/lib/i18n';
import { localizedPath, loginPathFor } from '@/lib/routes';
import { PayFeeOnline } from './pay-fee';

export async function generateMetadata(): Promise<Metadata> {
  const { messages } = await getI18n();
  return { title: messages.academy.metaTitle };
}

export default async function AcademyPage() {
  const { locale, messages } = await getI18n();
  return (
    <div className="flex flex-1 flex-col">
      <SiteHeader locale={locale} messages={messages} />
      <main className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-6">
        <div>
          <h1 className="text-2xl">{messages.academy.title}</h1>
          <p className="max-w-prose text-muted-foreground">{messages.academy.subtitle}</p>
        </div>
        <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
          <Academy locale={locale} />
        </Suspense>
      </main>
    </div>
  );
}

function scheduleText(schedules: ScheduleRow[], locale: Locale, t: Messages['academy']) {
  return schedules
    .map((s) =>
      formatMessage(t.scheduleItem, {
        day: weekdayName(s.day_of_week, LOCALE_TAGS[locale]),
        from: s.start_time.slice(0, 5),
        to: s.end_time.slice(0, 5),
      }),
    )
    .join(' · ');
}

async function Academy({ locale }: { locale: Locale }) {
  const { messages } = await getI18n();
  const t = messages.academy;
  const [batches, schedules, profile, venue] = await Promise.all([
    listBatches(),
    listSchedules(),
    getCurrentProfile(),
    getVenue(),
  ]);
  const active = batches.filter((b) => b.is_active);
  const name = (row: { name_en: string; name_hi: string }) =>
    locale === 'hi' ? row.name_hi : row.name_en;
  const scheduleFor = (b: BatchRow) => schedules.filter((s) => s.batch_id === b.id);

  return (
    <div className="grid gap-8">
      <section className="grid gap-3">
        <h2 className="text-lg">{t.batches}</h2>
        {active.length === 0 && <p className="text-muted-foreground">{t.noBatches}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          {active.map((b) => (
            <Card key={b.id}>
              <CardHeader>
                <CardTitle>{name(b)}</CardTitle>
                <CardDescription>
                  {t.levels[b.level]} · {formatMessage(t.ages, { min: b.age_min, max: b.age_max })}
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-1 text-sm">
                <p>{scheduleText(scheduleFor(b), locale, t)}</p>
                <p className="font-semibold">
                  {formatMessage(t.fee, { amount: formatPaise(b.monthly_fee_paise, locale) })}
                </p>
                {b.girls_only && <p className="text-muted-foreground">{t.girlsOnly}</p>}
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {profile ? (
        <ParentArea
          locale={locale}
          messages={messages}
          userId={profile.id}
          prefill={{ phone: profile.phone, name: profile.fullName }}
          batches={active}
          batchName={(id) => {
            const b = batches.find((x) => x.id === id);
            return b ? name(b) : '';
          }}
          today={toLocalDateTime(new Date(), venue.timezone).date}
        />
      ) : (
        <Button asChild className="justify-self-start">
          <Link href={loginPathFor(locale, localizedPath(locale, '/academy'))}>
            {messages.home.ctaLogin}
          </Link>
        </Button>
      )}
    </div>
  );
}

async function ParentArea({
  locale,
  messages,
  userId,
  prefill,
  batches,
  batchName,
  today,
}: {
  locale: Locale;
  messages: Messages;
  userId: string;
  prefill: { phone: string | null; name: string | null };
  batches: BatchRow[];
  batchName: (id: string) => string;
  today: string;
}) {
  const t = messages.academy;
  const children = await listMyChildren(userId);
  const childIds = children.map((c) => c.id);
  const [guardians, enrolments, consentVersion] = await Promise.all([
    listGuardians(childIds),
    listEnrolments(childIds),
    getConsentVersion(),
  ]);
  const enrolmentIds = enrolments.map((e) => e.id);
  const [invoices, attendance, tokens] = await Promise.all([
    listInvoices(enrolmentIds),
    listAttendance(enrolmentIds),
    Promise.all(
      enrolments.map(async (e) => {
        const token = await issueChildToken(e.id);
        // Our own base64url token: the SVG contains no user-controlled markup.
        const svg = await QRCode.toString(token, {
          type: 'svg',
          margin: 1,
          color: { dark: '#0B1F3A', light: '#FFFFFF' },
        });
        return [e.id, svg] as const;
      }),
    ).then((pairs) => new Map(pairs)),
  ]);
  const form = { savedLabel: messages.admin.saved, errors: messages.errors };

  return (
    <section className="grid gap-4">
      <h2 className="text-lg">{t.myChildren}</h2>
      {children.length === 0 && <p className="text-muted-foreground">{t.noChildren}</p>}

      {children.map((child) => (
        <Card key={child.id}>
          <CardHeader>
            <CardTitle>{child.full_name}</CardTitle>
            <CardDescription>
              {formatMessage(t.age, { age: ageOn(child.dob, today) })}
              {child.school ? ` · ${child.school}` : ''}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5">
            {enrolments
              .filter((e) => e.child_id === child.id)
              .map((e) => (
                <div key={e.id} className="grid gap-3 rounded-lg border p-3">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="grid gap-1">
                      <p className="font-semibold">
                        {formatMessage(t.enrolled, { batch: batchName(e.batch_id) })}
                      </p>
                      <ul className="text-sm text-muted-foreground">
                        {attendance
                          .filter((a) => a.enrolment_id === e.id)
                          .slice(0, 5)
                          .map((a) => (
                            <li key={a.id}>
                              {formatDayLabel(a.session_date, locale)}:{' '}
                              {t.attendanceStatus[a.status]}
                              {a.note ? ` — ${a.note}` : ''}
                            </li>
                          ))}
                      </ul>
                    </div>
                    <figure className="grid justify-items-center gap-1">
                      <div
                        role="img"
                        aria-label={t.childQr}
                        className="w-32 rounded bg-white p-1 [&_svg]:h-auto [&_svg]:w-full"
                        dangerouslySetInnerHTML={{ __html: tokens.get(e.id) ?? '' }}
                      />
                      <figcaption className="max-w-32 text-center text-xs text-muted-foreground">
                        {t.childQr}
                      </figcaption>
                    </figure>
                  </div>
                  <h3 className="text-sm font-semibold">{t.fees}</h3>
                  <ul className="grid gap-2">
                    {invoices
                      .filter((i) => i.enrolment_id === e.id)
                      .map((inv) => {
                        const outstanding = inv.amount_paise - inv.paid_paise;
                        return (
                          <li key={inv.id} className="grid gap-2 text-sm">
                            <span>
                              {formatMessage(t.invoiceLine, {
                                period: formatDayLabel(inv.period_start, locale),
                                paid: formatPaise(inv.paid_paise, locale),
                                amount: formatPaise(inv.amount_paise, locale),
                              })}{' '}
                              · <strong>{t.invoiceStatus[inv.status]}</strong>
                              {outstanding > 0 &&
                                ` · ${formatMessage(t.dueOn, { date: formatDayLabel(inv.due_date, locale) })}`}
                            </span>
                            {outstanding > 0 && !inv.waived && (
                              <div className="flex flex-wrap gap-4">
                                <PayFeeOnline
                                  invoiceId={inv.id}
                                  outstandingRupees={paiseToRupeesInput(outstanding)}
                                  prefill={prefill}
                                  messages={{
                                    academy: t,
                                    checkout: messages.checkout,
                                    errors: messages.errors,
                                  }}
                                />
                                <ActionForm
                                  action={payFeeFromWallet}
                                  submitLabel={t.payWallet}
                                  variant="outline"
                                  {...form}
                                >
                                  <Hidden name="invoiceId" value={inv.id} />
                                  <TextField
                                    label={t.amount}
                                    name="amount"
                                    inputMode="decimal"
                                    defaultValue={paiseToRupeesInput(outstanding)}
                                    className="w-28"
                                  />
                                </ActionForm>
                              </div>
                            )}
                          </li>
                        );
                      })}
                  </ul>
                  <ActionForm
                    action={stopEnrolment}
                    submitLabel={t.stopEnrolment}
                    variant="outline"
                    {...form}
                  >
                    <Hidden name="id" value={e.id} />
                  </ActionForm>
                </div>
              ))}

            <div className="grid gap-2">
              <h3 className="text-sm font-semibold">{t.guardians}</h3>
              {guardians
                .filter((g) => g.child_id === child.id)
                .map((g) => (
                  <ActionForm
                    key={g.id}
                    action={removeGuardian}
                    submitLabel={t.remove}
                    variant="outline"
                    {...form}
                  >
                    <Hidden name="id" value={g.id} />
                    <span className="text-sm">
                      {g.name} ({g.relation}) · {g.phone}
                    </span>
                  </ActionForm>
                ))}
              <ActionForm action={addGuardian} submitLabel={t.addGuardian} resetOnSuccess {...form}>
                <Hidden name="childId" value={child.id} />
                <TextField label={t.guardianName} name="name" />
                <TextField label={t.guardianPhone} name="phone" inputMode="numeric" />
                <TextField label={t.relation} name="relation" className="w-32" />
              </ActionForm>
            </div>
          </CardContent>
        </Card>
      ))}

      {children.length > 0 && batches.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t.enrolTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm action={enrolChild} submitLabel={t.enrol} {...form}>
              <Hidden name="consentVersion" value={consentVersion} />
              <SelectField
                label={t.child}
                name="childId"
                options={children.map((c) => ({ value: c.id, label: c.full_name }))}
              />
              <SelectField
                label={t.batch}
                name="batchId"
                options={batches.map((b) => ({ value: b.id, label: batchName(b.id) }))}
              />
              <TextField label={t.schoolCode} name="schoolCode" required={false} className="w-40" />
              <div className="grid w-full gap-1">
                <CheckboxField
                  label={formatMessage(t.consentLabel, { version: consentVersion })}
                  name="consent"
                />
                <CheckboxField label={t.photoConsent} name="photoConsent" />
              </div>
            </ActionForm>
          </CardContent>
        </Card>
      )}

      <Card className="border-dashed">
        <CardHeader>
          <CardTitle>{t.addChild}</CardTitle>
        </CardHeader>
        <CardContent>
          <ActionForm action={addChild} submitLabel={t.save} resetOnSuccess {...form}>
            <TextField label={t.childName} name="fullName" />
            <TextField label={t.dob} name="dob" type="date" />
            <SelectField
              label={t.gender}
              name="gender"
              options={GENDERS.map((g) => ({ value: g, label: t.genders[g] }))}
            />
            <TextField label={t.school} name="school" required={false} />
            <TextField label={t.emergencyContact} name="emergencyContact" inputMode="numeric" />
            <TextField
              label={t.medicalNotes}
              name="medicalNotes"
              required={false}
              className="w-full"
            />
          </ActionForm>
        </CardContent>
      </Card>
    </section>
  );
}
