import type { PGlite, Transaction } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { actAs, as, attempt, createTestDb, scalar, SEED, USERS } from './db';

let db: PGlite;
let today: string;
let todayDow: number;
let tomorrowDow: number;

beforeAll(async () => {
  db = await createTestDb();
  today = (await scalar<string>(db, `select private.local_today()::text`))!;
  todayDow = (await scalar<number>(db, `select extract(dow from private.local_today())::int`))!;
  tomorrowDow = (todayDow + 1) % 7;
});

const errorOf = (result: Awaited<ReturnType<typeof attempt>>) => (result.ok ? 'ok' : result.error);
const day = (offset: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
const ist = (date: string, time: string) => `${date}T${time}:00+05:30`;
const CONSENT = '2026-10-v1';

/** Batch on court 4 (as admin) with sessions today and tomorrow 17:00-19:00. */
async function createBatch(
  tx: Transaction,
  { capacity = 10, girlsOnly = false, fee = 150000, coach = USERS.coach as string } = {},
) {
  await actAs(tx, USERS.admin);
  const id = (await scalar<string>(
    tx,
    `insert into public.batches (sport_id, name_en, name_hi, age_min, age_max, coach_id, capacity,
       monthly_fee_paise, girls_only, female_staff_confirmed)
     values ($1, 'Kids Beginners', 'बच्चों का बैच', 8, 12, $2, $3, $4, $5, $5) returning id`,
    [SEED.badminton, coach, capacity, fee, girlsOnly],
  ))!;
  for (const dow of [todayDow, tomorrowDow]) {
    await tx.query(
      `insert into public.batch_schedule (batch_id, resource_id, day_of_week, start_time, end_time, valid_from)
       values ($1, $2, $3, '17:00', '19:00', $4::date)`,
      [id, SEED.court4, dow, today],
    );
  }
  return id;
}

async function addChild(
  tx: Transaction,
  parent: string,
  { name = 'Aarav', ageYears = 10, gender = 'male' } = {},
) {
  await actAs(tx, parent);
  const id = (await scalar<string>(
    tx,
    `insert into public.children (full_name, dob, gender, emergency_contact, medical_notes)
     values ($1, ($4::date - make_interval(years => $2))::date, $3, '+919811111111', 'Asthma: inhaler in bag')
     returning id`,
    [name, ageYears, gender, today],
  ))!;
  await tx.query(
    `insert into public.authorised_guardians (child_id, name, phone, relation)
     values ($1, 'Sunita', '+919822222222', 'Mother')`,
    [id],
  );
  return id;
}

const enrol = (
  tx: Transaction,
  batch: string,
  child: string,
  school: string | null = null,
  consent = CONSENT,
) =>
  attempt(tx, `select public.enrol_child($1, $2, $3, $4, true) as id`, [
    batch,
    child,
    school,
    consent,
  ]);

describe('batch blocks', () => {
  it('blocks the batch court for public booking (README §16 Phase 5 exit criterion)', async () => {
    await as(db, 'postgres', async (tx) => {
      await createBatch(tx);
      const blocks = await scalar<number>(
        tx,
        `select count(*)::int from public.resource_blocks where source = 'batch' and resource_id = $1`,
        [SEED.court4],
      );
      expect(blocks).toBeGreaterThanOrEqual(8);

      await actAs(tx, USERS.customer);
      const hold = await attempt(
        tx,
        `select * from public.hold_booking($1, $2::timestamptz, $3::timestamptz)`,
        [SEED.court4, ist(day(1), '17:00'), ist(day(1), '18:00')],
      );
      expect(errorOf(hold)).toBe('slot_unavailable');
      const status = await scalar(
        tx,
        `select status from public.get_availability($1, $2::date) where resource_id = $3 and starts_at = $4::timestamptz`,
        [SEED.badminton, day(1), SEED.court4, ist(day(1), '18:00')],
      );
      expect(status).toBe('blocked');
      // Other courts stay open (README: one court reserved for batches).
      expect(
        errorOf(
          await attempt(
            tx,
            `select * from public.hold_booking($1, $2::timestamptz, $3::timestamptz)`,
            [SEED.court3, ist(day(1), '17:00'), ist(day(1), '18:00')],
          ),
        ),
      ).toBe('ok');
    });
  });

  it('refuses a schedule that clashes with an existing booking', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(
        `insert into public.bookings (user_id, resource_id, time_range, status, price_paise)
         values ($1, $2, tstzrange($3::timestamptz, $4::timestamptz), 'confirmed', 30000)`,
        [USERS.customer, SEED.court4, ist(day(1), '17:00'), ist(day(1), '18:00')],
      );
      await expect(createBatch(tx)).rejects.toThrow(/overlaps an active booking/);
    });
  });

  it('removes future blocks when a batch is deactivated, and extends idempotently', async () => {
    await as(db, 'postgres', async (tx) => {
      const batch = await createBatch(tx);
      await actAs(tx, 'postgres');
      const count = () =>
        scalar<number>(
          tx,
          `select count(*)::int from public.resource_blocks where source = 'batch'`,
        );
      const before = await count();
      await tx.query('select public.extend_batch_blocks()');
      expect(await count()).toBe(before);
      await actAs(tx, USERS.admin);
      await tx.query(`update public.batches set is_active = false where id = $1`, [batch]);
      await actAs(tx, 'postgres');
      expect(await count()).toBe(0);
    });
  });
});

describe('coach vetting', () => {
  it('rejects batches led by an unverified coach', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(`insert into public.user_roles (user_id, role) values ($1, 'coach')`, [
        USERS.customer2,
      ]);
      await expect(createBatch(tx, { coach: USERS.customer2 })).rejects.toThrow(
        'coach_not_verified',
      );
    });
  });

  it('only admins can approve; a coach edit sends the record back to pending', async () => {
    await as(db, 'postgres', async (tx) => {
      await actAs(tx, USERS.coach);
      await tx.query(
        `update public.coach_verifications set notes = 'new phone' where coach_id = $1`,
        [USERS.coach],
      );
      expect(
        await scalar(tx, `select status from public.coach_verifications where coach_id = $1`, [
          USERS.coach,
        ]),
      ).toBe('pending');
      await tx.query(
        `update public.coach_verifications set status = 'approved' where coach_id = $1`,
        [USERS.coach],
      );
      expect(
        await scalar(tx, `select status from public.coach_verifications where coach_id = $1`, [
          USERS.coach,
        ]),
      ).toBe('pending');
      await actAs(tx, USERS.admin);
      await tx.query(
        `update public.coach_verifications set status = 'approved' where coach_id = $1`,
        [USERS.coach],
      );
      expect(
        await scalar(tx, `select approved_by from public.coach_verifications where coach_id = $1`, [
          USERS.coach,
        ]),
      ).toBe(USERS.admin);
    });
  });
});

describe('enrolment', () => {
  it('enrols an eligible child with consent and raises the first invoice', async () => {
    await as(db, 'postgres', async (tx) => {
      const batch = await createBatch(tx);
      const child = await addChild(tx, USERS.customer);
      expect(errorOf(await enrol(tx, batch, child, null, 'old'))).toBe('consent_required');
      const result = await enrol(tx, batch, child);
      expect(result.ok).toBe(true);
      expect(errorOf(await enrol(tx, batch, child))).toBe('already_enrolled');
      const invoice = (
        await tx.query<{ amount_paise: number; status: string; period_start: string }>(
          `select amount_paise, status, period_start::text from public.fee_invoices`,
        )
      ).rows;
      expect(invoice).toEqual([
        { amount_paise: 150000, status: 'due', period_start: `${today.slice(0, 7)}-01` },
      ]);

      await actAs(tx, USERS.customer2);
      expect(errorOf(await enrol(tx, batch, child))).toBe('forbidden');
    });
  });

  it('checks age, girls-only batches and capacity', async () => {
    await as(db, 'postgres', async (tx) => {
      const small = await createBatch(tx, { capacity: 1 });
      const tooYoung = await addChild(tx, USERS.customer, { name: 'Tiny', ageYears: 5 });
      expect(errorOf(await enrol(tx, small, tooYoung))).toBe('batch_not_eligible');
      const first = await addChild(tx, USERS.customer, { name: 'First' });
      expect((await enrol(tx, small, first)).ok).toBe(true);
      const second = await addChild(tx, USERS.customer2, { name: 'Second' });
      expect(errorOf(await enrol(tx, small, second))).toBe('batch_full');

      await actAs(tx, USERS.admin);
      await tx.query(`delete from public.batch_schedule`);
      const girls = await createBatch(tx, { girlsOnly: true });
      const boy = await addChild(tx, USERS.customer, { name: 'Boy' });
      expect(errorOf(await enrol(tx, girls, boy))).toBe('batch_not_eligible');
      const girl = await addChild(tx, USERS.customer, { name: 'Girl', gender: 'female' });
      expect((await enrol(tx, girls, girl)).ok).toBe(true);
    });
  });

  it('applies the larger of the school and sibling discounts', async () => {
    await as(db, 'postgres', async (tx) => {
      await actAs(tx, USERS.admin);
      await tx.query(
        `insert into public.schools (name, code, discount_percent) values ('DPS Chhindwara', 'DPS26', 20)`,
      );
      const batch = await createBatch(tx);
      const elder = await addChild(tx, USERS.customer, { name: 'Elder' });
      expect(errorOf(await enrol(tx, batch, elder, 'NOPE'))).toBe('school_code_invalid');
      await enrol(tx, batch, elder);
      const younger = await addChild(tx, USERS.customer, { name: 'Younger', ageYears: 9 });
      await enrol(tx, batch, younger);
      const third = await addChild(tx, USERS.customer, { name: 'Third', ageYears: 11 });
      await enrol(tx, batch, third, ' dps26 ');
      const fees = await tx.query<{ full_name: string; fee_paise: number }>(
        `select c.full_name, e.fee_paise from public.enrolments e join public.children c on c.id = e.child_id order by c.full_name`,
      );
      expect(fees.rows).toEqual([
        { full_name: 'Elder', fee_paise: 150000 },
        { full_name: 'Third', fee_paise: 120000 },
        { full_name: 'Younger', fee_paise: 135000 },
      ]);
    });
  });
});

describe('school statements', () => {
  it('lists a school’s invoices for the month and settles them in one payment', async () => {
    await as(db, 'postgres', async (tx) => {
      await actAs(tx, USERS.admin);
      const school = await scalar<string>(
        tx,
        `insert into public.schools (name, code, discount_percent) values ('DPS', 'DPS26', 20) returning id`,
      );
      const batch = await createBatch(tx);
      for (const name of ['Asha', 'Bilal']) {
        const child = await addChild(tx, USERS.customer, { name });
        await enrol(tx, batch, child, 'DPS26');
      }
      await enrol(tx, batch, await addChild(tx, USERS.customer2, { name: 'NoSchool' }));

      await actAs(tx, USERS.staff);
      const statement = await tx.query<{ child_name: string; amount_paise: number }>(
        `select child_name, amount_paise from public.school_invoice($1, $2::date)`,
        [school, today],
      );
      expect(statement.rows).toEqual([
        { child_name: 'Asha', amount_paise: 120000 },
        { child_name: 'Bilal', amount_paise: 120000 },
      ]);
      const pay = (key: string) =>
        attempt(
          tx,
          `select public.record_school_payment($1, $2::date, 'upi_counter', $3) as total`,
          [school, today, key],
        );
      const first = await pay('k1');
      expect(first.ok && (first.rows[0] as { total: number }).total).toBe(240000);
      const again = await pay('k1');
      expect(again.ok && (again.rows[0] as { total: number }).total).toBe(240000);
      expect(errorOf(await pay('k2'))).toBe('nothing_due');
      expect(
        await scalar(
          tx,
          `select count(*)::int from public.school_invoice($1, $2::date) where status = 'paid'`,
          [school, today],
        ),
      ).toBe(2);

      await actAs(tx, USERS.customer);
      expect(
        errorOf(
          await attempt(tx, `select * from public.school_invoice($1, $2::date)`, [school, today]),
        ),
      ).toBe('forbidden');
    });
  });
});

describe('fees', () => {
  async function invoiceFor(tx: Transaction) {
    const batch = await createBatch(tx);
    const child = await addChild(tx, USERS.customer);
    await enrol(tx, batch, child);
    return (await scalar<string>(tx, `select id from public.fee_invoices`))!;
  }

  it('accepts part payments from the wallet', async () => {
    await as(db, 'postgres', async (tx) => {
      const invoice = await invoiceFor(tx);
      await actAs(tx, 'postgres');
      await tx.query(`select public.wallet_post($1, 200000, 'referral')`, [USERS.customer]);
      await actAs(tx, USERS.customer);
      const pay = (amount: number) =>
        attempt(tx, `select public.pay_fee_with_wallet($1, $2)`, [invoice, amount]);
      expect((await pay(50000)).ok).toBe(true);
      expect(
        await scalar(tx, `select status from public.fee_invoices where id = $1`, [invoice]),
      ).toBe('partial');
      expect(errorOf(await pay(100001))).toBe('invalid_amount');
      expect((await pay(100000)).ok).toBe(true);
      expect(
        await scalar(tx, `select status from public.fee_invoices where id = $1`, [invoice]),
      ).toBe('paid');
      expect(await scalar(tx, 'select public.wallet_balance()')).toBe(50000);
    });
  });

  it('confirms online fee payments through the webhook, crediting any excess', async () => {
    await as(db, 'postgres', async (tx) => {
      const invoice = await invoiceFor(tx);
      await actAs(tx, USERS.customer);
      const prepared = (
        await tx.query<{ payment_id: string }>(
          `select * from public.prepare_fee_payment($1, 150000)`,
          [invoice],
        )
      ).rows[0]!;
      await actAs(tx, 'postgres');
      // A counter payment lands first, so the online one becomes excess.
      await tx.query(`update public.fee_invoices set paid_paise = 100000 where id = $1`, [invoice]);
      await tx.query(`select public.attach_razorpay_order($1, 'order_f1')`, [prepared.payment_id]);
      expect(
        await scalar(tx, `select public.confirm_razorpay_payment('order_f1', 'pay_f1', 150000)`),
      ).toBe('excess_to_wallet');
      expect(
        await scalar(tx, `select status from public.fee_invoices where id = $1`, [invoice]),
      ).toBe('paid');
      expect(await scalar(tx, `select private.wallet_balance_of($1)`, [USERS.customer])).toBe(
        100000,
      );
    });
  });

  it('lets staff find dues by phone and collect cash once', async () => {
    await as(db, 'postgres', async (tx) => {
      const invoice = await invoiceFor(tx);
      await actAs(tx, USERS.staff);
      const due = await tx.query<{ invoice_id: string; child_name: string }>(
        `select * from public.find_due_invoices('+919000000003')`,
      );
      expect(due.rows.map((r) => r.invoice_id)).toEqual([invoice]);
      await tx.query(`select public.open_cash_session(0)`);
      const collect = () =>
        scalar(tx, `select public.record_fee_at_counter($1, 150000, 'cash', 'k-1')`, [invoice]);
      expect(await collect()).toBe('paid');
      expect(await collect()).toBe('duplicate');
      await actAs(tx, USERS.customer);
      expect(
        errorOf(await attempt(tx, `select * from public.find_due_invoices('+919000000003')`)),
      ).toBe('forbidden');
    });
  });

  it('raises the monthly invoice once and reminds on the due date', async () => {
    await as(db, 'postgres', async (tx) => {
      const invoice = await invoiceFor(tx);
      await actAs(tx, 'postgres');
      expect(await scalar(tx, 'select public.generate_fee_invoices()')).toBe(0);
      await tx.query(`update public.fee_invoices set due_date = $2::date where id = $1`, [
        invoice,
        today,
      ]);
      await tx.query('select public.generate_fee_invoices()');
      await tx.query('select public.generate_fee_invoices()');
      expect(
        await scalar(
          tx,
          `select count(*)::int from public.notifications where template = 'academy_fee_due'`,
        ),
      ).toBe(1);
    });
  });
});

describe('coach mode', () => {
  async function setup(tx: Transaction) {
    const batch = await createBatch(tx);
    const child = await addChild(tx, USERS.customer);
    const result = await enrol(tx, batch, child);
    const enrolment = (result.ok && (result.rows[0] as { id: string }).id)!;
    return { batch, child, enrolment };
  }

  it('marks attendance and messages the parent', async () => {
    await as(db, 'postgres', async (tx) => {
      const { batch, enrolment } = await setup(tx);
      await actAs(tx, USERS.coach);
      const mark = (date: string, status = 'present') =>
        attempt(tx, `select public.mark_attendance($1, $2::date, $3, 'Good footwork')`, [
          enrolment,
          date,
          status,
        ]);
      expect((await mark(today)).ok).toBe(true);
      expect(errorOf(await mark(day(1)))).toBe('no_session');
      const roster = await tx.query<{
        child_name: string;
        status: string;
        medical_notes: string;
        guardians: unknown[];
      }>(`select * from public.coach_roster($1, $2::date)`, [batch, today]);
      expect(roster.rows[0]).toMatchObject({
        child_name: 'Aarav',
        status: 'present',
        medical_notes: 'Asthma: inhaler in bag',
      });
      expect(roster.rows[0]!.guardians).toHaveLength(1);

      await actAs(tx, 'postgres');
      const note = await tx.query<{
        template: string;
        phone: string;
        payload: { child_name: string };
      }>(
        `select template, phone, payload from public.notifications where template like 'academy_%'`,
      );
      expect(note.rows).toEqual([
        expect.objectContaining({
          template: 'academy_checked_in',
          phone: '+919000000003',
          payload: expect.objectContaining({ child_name: 'Aarav' }),
        }),
      ]);

      await actAs(tx, USERS.customer2);
      expect(errorOf(await mark(today))).toBe('forbidden');
    });
  });

  it('checks a child in with their permanent QR, rejecting forgeries', async () => {
    await as(db, 'postgres', async (tx) => {
      const { enrolment } = await setup(tx);
      await actAs(tx, USERS.customer);
      const token = (await scalar<string>(tx, `select public.issue_child_token($1)`, [enrolment]))!;
      await actAs(tx, USERS.coach);
      const scanned = await tx.query<{ child_name: string }>(
        `select * from public.scan_child_token($1)`,
        [token],
      );
      expect(scanned.rows[0]!.child_name).toBe('Aarav');
      const forged = token.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
      expect(
        errorOf(await attempt(tx, `select * from public.scan_child_token($1)`, [forged])),
      ).toBe('invalid_token');
      await actAs(tx, USERS.customer2);
      expect(errorOf(await attempt(tx, `select public.issue_child_token($1)`, [enrolment]))).toBe(
        'forbidden',
      );
    });
  });

  it('releases a child only to a listed guardian', async () => {
    await as(db, 'postgres', async (tx) => {
      const { enrolment } = await setup(tx);
      const otherChild = await addChild(tx, USERS.customer2, { name: 'Other' });
      await actAs(tx, USERS.coach);
      const attendance = await scalar<string>(
        tx,
        `select public.mark_attendance($1, $2::date, 'present')`,
        [enrolment, today],
      );
      await actAs(tx, 'postgres');
      const [own, other] = await Promise.all([
        scalar<string>(
          tx,
          `select g.id from public.authorised_guardians g join public.children c on c.id = g.child_id where c.full_name = 'Aarav'`,
        ),
        scalar<string>(tx, `select id from public.authorised_guardians where child_id = $1`, [
          otherChild,
        ]),
      ]);
      await actAs(tx, USERS.coach);
      expect(
        errorOf(await attempt(tx, `select public.record_pickup($1, $2)`, [attendance, other])),
      ).toBe('guardian_not_authorised');
      expect((await attempt(tx, `select public.record_pickup($1, $2)`, [attendance, own])).ok).toBe(
        true,
      );
      await actAs(tx, 'postgres');
      expect(
        await scalar(
          tx,
          `select count(*)::int from public.notifications where template = 'academy_pickup'`,
        ),
      ).toBe(1);
    });
  });

  it('releases a child to someone unlisted only with the parent’s one-time code', async () => {
    await as(db, 'postgres', async (tx) => {
      const { batch, enrolment } = await setup(tx);
      await actAs(tx, USERS.coach);
      const attendance = await scalar<string>(
        tx,
        `select public.mark_attendance($1, $2::date, 'present')`,
        [enrolment, today],
      );
      expect(
        errorOf(
          await attempt(tx, `select public.request_unknown_pickup($1, 'Uncle Ravi', '12345')`, [
            attendance,
          ]),
        ),
      ).toBe('invalid_input');
      const request = await scalar<string>(
        tx,
        `select public.request_unknown_pickup($1, 'Uncle Ravi', '+919833333333')`,
        [attendance],
      );
      await actAs(tx, 'postgres');
      const code = await scalar<string>(
        tx,
        `select payload ->> 'code' from public.notifications where template = 'academy_pickup_code'`,
      );
      expect(code).toMatch(/^\d{6}$/);
      const wrong = code === '000000' ? '111111' : '000000';

      await actAs(tx, USERS.customer2);
      expect(
        errorOf(await attempt(tx, `select public.confirm_unknown_pickup($1, $2)`, [request, code])),
      ).toBe('forbidden');
      await actAs(tx, USERS.coach);
      expect(
        await scalar(tx, `select public.confirm_unknown_pickup($1, $2)`, [request, wrong]),
      ).toBe(false);
      expect(
        await scalar(tx, `select public.confirm_unknown_pickup($1, $2)`, [request, code]),
      ).toBe(true);
      expect(
        errorOf(await attempt(tx, `select public.confirm_unknown_pickup($1, $2)`, [request, code])),
      ).toBe('pickup_code_expired');
      const roster = await tx.query<{ pickup_name: string }>(
        `select pickup_name from public.coach_roster($1, $2::date)`,
        [batch, today],
      );
      expect(roster.rows[0]!.pickup_name).toBe('Uncle Ravi');
    });
  });

  it('voids a pickup code after five wrong attempts', async () => {
    await as(db, 'postgres', async (tx) => {
      const { enrolment } = await setup(tx);
      await actAs(tx, USERS.coach);
      const attendance = await scalar<string>(
        tx,
        `select public.mark_attendance($1, $2::date, 'present')`,
        [enrolment, today],
      );
      const request = await scalar<string>(
        tx,
        `select public.request_unknown_pickup($1, 'Neighbour', '+919844444444')`,
        [attendance],
      );
      for (let i = 0; i < 5; i++) {
        await tx.query(`select public.confirm_unknown_pickup($1, 'abc')`, [request]);
      }
      expect(
        errorOf(await attempt(tx, `select public.confirm_unknown_pickup($1, 'abc')`, [request])),
      ).toBe('pickup_code_expired');
    });
  });

  it('logs incidents and notifies the parent immediately', async () => {
    await as(db, 'postgres', async (tx) => {
      const { enrolment } = await setup(tx);
      await actAs(tx, USERS.coach);
      await tx.query(
        `select public.report_incident($1, 'Twisted ankle during warm-up', 'medium')`,
        [enrolment],
      );
      await actAs(tx, USERS.customer);
      expect(
        await scalar(
          tx,
          'select count(*)::int from public.incident_log where parent_notified_at is not null',
        ),
      ).toBe(1);
    });
  });
});

describe("children's data", () => {
  it('is visible only to the parent, the assigned coach and admin', async () => {
    await as(db, 'postgres', async (tx) => {
      const batch = await createBatch(tx);
      const child = await addChild(tx, USERS.customer);
      const count = (actor: string) =>
        actAs(tx, actor).then(() =>
          scalar<number>(tx, 'select count(*)::int from public.children'),
        );
      expect(await count(USERS.coach)).toBe(0);
      await actAs(tx, USERS.customer);
      await enrol(tx, batch, child);
      expect(await count(USERS.customer)).toBe(1);
      expect(await count(USERS.coach)).toBe(1);
      expect(await count(USERS.admin)).toBe(1);
      expect(await count(USERS.customer2)).toBe(0);
      expect(await count(USERS.staff)).toBe(0);
      expect(
        await actAs(tx, USERS.customer2).then(() =>
          scalar<number>(tx, 'select count(*)::int from public.authorised_guardians'),
        ),
      ).toBe(0);
      await actAs(tx, USERS.customer2);
      expect(
        errorOf(
          await attempt(
            tx,
            `insert into public.children (parent_id, full_name, dob, emergency_contact) values ($1, 'X', '2016-01-01', '+919811111111')`,
            [USERS.customer],
          ),
        ),
      ).toMatch(/row-level security/);
    });
  });
});
