import type { PGlite, Transaction } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { actAs, as, attempt, createTestDb, scalar, SEED, USERS } from './db';

let db: PGlite;
let today: string;

beforeAll(async () => {
  db = await createTestDb();
  today = (await scalar<string>(db, `select private.local_today()::text`))!;
});

const errorOf = (result: Awaited<ReturnType<typeof attempt>>) => (result.ok ? 'ok' : result.error);
const day = (offset: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
const ist = (date: string, time: string) => `${date}T${time}:00+05:30`;

/** Active membership (inserted as postgres) for `user` on plan `code`. Returns its id. */
async function giveMembership(
  tx: Transaction,
  code: string,
  { user = USERS.customer as string, startOffset = 0, days = 30 } = {},
) {
  await actAs(tx, 'postgres');
  return (await scalar<string>(
    tx,
    `insert into public.memberships (user_id, plan_id, status, price_paise, start_date, end_date)
     select $1, id, 'active', price_paise, $3::date, $3::date + $4::int - 1
     from public.membership_plans where code = $2
     returning id`,
    [user, code, day(startOffset), days],
  ))!;
}

async function addPlan(tx: Transaction, code: string, type: string, config: object, extra = '') {
  await actAs(tx, 'postgres');
  await tx.query(
    `insert into public.membership_plans
       (code, name_en, name_hi, duration_days, price_paise, benefit_type, benefit_config ${extra ? ', sports' : ''})
     values ($1, $1, $1, 30, 100000, $2, $3 ${extra ? `, ${extra}` : ''})`,
    [code, type, JSON.stringify(config)],
  );
}

type Hold = { booking_id: string; price_paise: number };
async function hold(
  tx: Transaction,
  date: string,
  from: string,
  to: string,
  court: string = SEED.court1,
) {
  const result = await attempt(
    tx,
    `select * from public.hold_booking($1, $2::timestamptz, $3::timestamptz)`,
    [court, ist(date, from), ist(date, to)],
  );
  return result.ok ? (result.rows[0] as Hold) : result.error;
}

describe('plans', () => {
  it('ships the README starting plans, readable by anyone', async () => {
    const rows = await as(
      db,
      'anon',
      async (tx) =>
        (
          await tx.query<{ code: string; price_paise: number; benefit_config: { hours: number } }>(
            `select code, price_paise, benefit_config from public.membership_plans order by sort_order`,
          )
        ).rows,
    );
    expect(rows.map((r) => [r.code, r.price_paise, r.benefit_config.hours])).toEqual([
      ['monthly', 200000, 8],
      ['quarterly', 540000, 24],
      ['half_yearly', 960000, 48],
      ['yearly', 1800000, 96],
    ]);
  });

  it('starting plans cover badminton; the inactive Super plan covers every sport', async () => {
    await as(db, 'postgres', async (tx) => {
      const rows = (
        await tx.query<{ code: string; sports: string[] | null; is_active: boolean }>(
          `select code, sports, is_active from public.membership_plans order by sort_order`,
        )
      ).rows;
      expect(rows.map((r) => [r.code, r.sports, r.is_active])).toEqual([
        ['monthly', [SEED.badminton], true],
        ['quarterly', [SEED.badminton], true],
        ['half_yearly', [SEED.badminton], true],
        ['yearly', [SEED.badminton], true],
        ['super_monthly', null, false],
      ]);
      expect(
        errorOf(
          await attempt(
            tx,
            `update public.membership_plans set sports = '{}' where code = 'monthly'`,
          ),
        ),
      ).toMatch(/membership_plans_sports_not_empty/);
    });
  });

  it('rejects malformed benefit configs and non-admin edits', async () => {
    await as(db, 'postgres', async (tx) => {
      for (const [type, config] of [
        ['percent_discount', { percent: 0 }],
        ['percent_discount', { percent: '20' }],
        ['included_hours', { hours: 8 }],
        ['unlimited_offpeak', { peak_percent: 12.5 }],
      ] as const) {
        const result = await attempt(
          tx,
          `insert into public.membership_plans (code, name_en, name_hi, duration_days, price_paise, benefit_type, benefit_config)
           values ('bad', 'Bad', 'Bad', 30, 1000, $1, $2)`,
          [type, JSON.stringify(config)],
        );
        expect(errorOf(result)).toMatch(/check constraint/);
      }
      await actAs(tx, USERS.staff);
      expect(errorOf(await attempt(tx, `update public.membership_plans set price_paise = 1`))).toBe(
        'ok',
      );
      expect(
        await scalar(tx, `select count(*)::int from public.membership_plans where price_paise = 1`),
      ).toBe(0);
    });
  });
});

describe('purchase', () => {
  it('activates a wallet purchase today for the plan duration and notifies', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(`select public.wallet_post($1, 250000, 'referral')`, [USERS.customer]);
      const plan = await scalar<string>(
        tx,
        `select id from public.membership_plans where code = 'monthly'`,
      );
      await actAs(tx, USERS.customer);
      const id = await scalar<string>(tx, `select public.start_membership_purchase($1)`, [plan]);
      expect(await scalar(tx, `select public.buy_membership_with_wallet($1)`, [id])).toBe(
        'confirmed',
      );
      const m = (
        await tx.query<{ status: string; start_date: string; end_date: string }>(
          `select status, start_date::text, end_date::text from public.memberships where id = $1`,
          [id],
        )
      ).rows[0]!;
      expect(m).toEqual({ status: 'active', start_date: today, end_date: day(29) });
      expect(await scalar(tx, 'select public.wallet_balance()')).toBe(50000);
      expect(errorOf(await attempt(tx, `select public.buy_membership_with_wallet($1)`, [id]))).toBe(
        'membership_not_pending',
      );

      await actAs(tx, 'postgres');
      expect(await scalar(tx, `select public.is_member($1)`, [USERS.customer])).toBe(true);
      expect(await scalar(tx, `select public.is_member($1)`, [USERS.customer2])).toBe(false);
      expect(
        await scalar(tx, `select template from public.notifications where membership_id = $1`, [
          id,
        ]),
      ).toBe('membership_purchased');
    });
  });

  it('starts an early renewal the day after the current plan ends', async () => {
    await as(db, 'postgres', async (tx) => {
      await giveMembership(tx, 'monthly');
      await tx.query(`select public.wallet_post($1, 200000, 'referral')`, [USERS.customer]);
      const plan = await scalar<string>(
        tx,
        `select id from public.membership_plans where code = 'monthly'`,
      );
      await actAs(tx, USERS.customer);
      const id = await scalar<string>(tx, `select public.start_membership_purchase($1)`, [plan]);
      await tx.query(`select public.buy_membership_with_wallet($1)`, [id]);
      expect(
        await scalar(tx, `select start_date::text from public.memberships where id = $1`, [id]),
      ).toBe(day(30));
    });
  });

  it('keeps the membership pending when the wallet is short', async () => {
    await as(db, 'postgres', async (tx) => {
      const plan = await scalar<string>(
        tx,
        `select id from public.membership_plans where code = 'monthly'`,
      );
      await actAs(tx, USERS.customer);
      const id = await scalar<string>(tx, `select public.start_membership_purchase($1)`, [plan]);
      expect(errorOf(await attempt(tx, `select public.buy_membership_with_wallet($1)`, [id]))).toBe(
        'insufficient_wallet',
      );
      expect(await scalar(tx, `select status from public.memberships where id = $1`, [id])).toBe(
        'pending',
      );
    });
  });

  it('activates through the Razorpay webhook exactly once', async () => {
    await as(db, 'postgres', async (tx) => {
      const plan = await scalar<string>(
        tx,
        `select id from public.membership_plans where code = 'yearly'`,
      );
      await actAs(tx, USERS.customer);
      const id = await scalar<string>(tx, `select public.start_membership_purchase($1)`, [plan]);
      const payment = (
        await tx.query<{ payment_id: string; amount_paise: number }>(
          `select * from public.prepare_membership_payment($1)`,
          [id],
        )
      ).rows[0]!;
      expect(payment.amount_paise).toBe(1800000);
      await actAs(tx, 'postgres');
      await tx.query(`select public.attach_razorpay_order($1, 'order_m1')`, [payment.payment_id]);
      const confirm = `select public.confirm_razorpay_payment('order_m1', 'pay_m1', 1800000)`;
      expect(await scalar(tx, confirm)).toBe('confirmed');
      expect(await scalar(tx, confirm)).toBe('duplicate');
      expect(
        await scalar(tx, `select end_date::text from public.memberships where id = $1`, [id]),
      ).toBe(day(364));
    });
  });

  it('lets staff sell a plan at the counter for cash, idempotently', async () => {
    await as(db, USERS.staff, async (tx) => {
      const plan = await scalar<string>(
        tx,
        `select id from public.membership_plans where code = 'monthly'`,
      );
      const sell = (phone: string, key: string) =>
        attempt(tx, `select * from public.sell_membership_at_counter($1, $2, 'cash', $3)`, [
          phone,
          plan,
          key,
        ]);
      expect(errorOf(await sell('+919000000003', 'k1'))).toBe('no_open_cash_session');
      await tx.query(`select public.open_cash_session(0)`);
      expect(errorOf(await sell('+919999999999', 'k2'))).toBe('customer_not_found');
      const first = await sell('+919000000003', 'k3');
      const again = await sell('+919000000003', 'k3');
      expect(first.ok && again.ok && again.rows[0]).toEqual(first.ok && first.rows[0]);
      expect(
        await scalar(tx, `select count(*)::int from public.memberships where status = 'active'`),
      ).toBe(1);
      const closed = await tx.query<{ expected_cash_paise: number }>(
        `select * from public.close_cash_session(200000)`,
      );
      expect(closed.rows[0]!.expected_cash_paise).toBe(200000);

      await actAs(tx, USERS.customer);
      expect(errorOf(await sell('+919000000003', 'k4'))).toBe('forbidden');
    });
  });
});

describe('member booking window and limits', () => {
  it('opens 7 days for members and 2 for everyone else', async () => {
    await as(db, 'postgres', async (tx) => {
      await actAs(tx, USERS.customer);
      expect(await hold(tx, day(5), '10:00', '11:00')).toBe('window_closed');
      const bookable = `select count(*)::int from public.get_availability($1, $2::date) where bookable`;
      expect(await scalar(tx, bookable, [SEED.badminton, day(5)])).toBe(0);

      await giveMembership(tx, 'monthly');
      await actAs(tx, USERS.customer);
      expect(await scalar(tx, bookable, [SEED.badminton, day(5)])).toBeGreaterThan(0);
      expect(await hold(tx, day(5), '10:00', '11:00')).toMatchObject({ price_paise: 0 });
      expect(await hold(tx, day(8), '10:00', '11:00')).toBe('window_closed');
    });
  });

  it('allows 3 hours a day for members', async () => {
    await as(db, 'postgres', async (tx) => {
      await giveMembership(tx, 'monthly');
      await actAs(tx, USERS.customer);
      expect(typeof (await hold(tx, day(1), '10:00', '13:00'))).toBe('object');
      expect(await hold(tx, day(1), '14:00', '15:00', SEED.court2)).toBe('daily_limit');
    });
  });
});

describe('member pricing', () => {
  it('included hours: free until used up, then ₹270/hr (never above the standard rate)', async () => {
    await as(db, 'postgres', async (tx) => {
      const membership = await giveMembership(tx, 'monthly');
      // 7 of 8 included hours already played.
      await tx.query(
        `insert into public.bookings (user_id, resource_id, time_range, status, price_paise, membership_id, member_covered_minutes)
         values ($1, $2, tstzrange(now() - interval '3 days', now() - interval '3 days' + interval '7 hours'),
                 'completed', 0, $3, 420)`,
        [USERS.customer, SEED.court4, membership],
      );
      await actAs(tx, USERS.customer);
      const first = await hold(tx, day(1), '10:00', '12:00');
      expect(first).toMatchObject({ price_paise: 27000 });
      const covered = await scalar(
        tx,
        `select member_covered_minutes from public.bookings where id = $1`,
        [(first as Hold).booking_id],
      );
      expect(covered).toBe(60);
      expect(
        await scalar(tx, `select list_price_paise from public.bookings where id = $1`, [
          (first as Hold).booking_id,
        ]),
      ).toBe(60000);

      // All 8 hours now committed (7 played + 1 held): the grid shows the overage price.
      const gridPrice = await scalar(
        tx,
        `select price_paise from public.get_availability($1, $2::date)
         where resource_id = $3 and starts_at = $4::timestamptz`,
        [SEED.badminton, day(2), SEED.court1, ist(day(2), '10:00')],
      );
      expect(gridPrice).toBe(27000);

      await actAs(tx, 'postgres');
      await tx.query(
        `update public.pricing_rules set price_paise = 25000 where daypart = 'offpeak'`,
      );
      await actAs(tx, USERS.customer);
      expect(await hold(tx, day(2), '10:00', '11:00')).toMatchObject({ price_paise: 25000 });
    });
  });

  it('included hours come back when a covered hold expires or is cancelled', async () => {
    await as(db, 'postgres', async (tx) => {
      const membership = await giveMembership(tx, 'monthly');
      await tx.query(
        `insert into public.bookings (user_id, resource_id, time_range, status, price_paise, membership_id, member_covered_minutes)
         values ($1, $2, tstzrange(now() - interval '3 days', now() - interval '3 days' + interval '8 hours'),
                 'completed', 0, $3, 480)`,
        [USERS.customer, SEED.court4, membership],
      );
      await actAs(tx, USERS.customer);
      expect(await hold(tx, day(1), '10:00', '11:00')).toMatchObject({ price_paise: 27000 });
      await actAs(tx, 'postgres');
      await tx.query(`update public.bookings set status = 'cancelled' where status = 'completed'`);
      await actAs(tx, USERS.customer);
      expect(await hold(tx, day(1), '11:00', '12:00')).toMatchObject({ price_paise: 0 });
    });
  });

  it('percent discount: 20% off every slot, rounded down to the paisa', async () => {
    await as(db, 'postgres', async (tx) => {
      await addPlan(tx, 'pct20', 'percent_discount', { percent: 20 });
      await tx.query(`update public.pricing_rules set price_paise = 30001 where daypart = 'peak'`);
      await giveMembership(tx, 'pct20');
      await actAs(tx, USERS.customer);
      // 16:00 off-peak 30000 -> 24000; 17:00 peak 30001 -> 24000 (24000.8 floored).
      expect(await hold(tx, day(1), '16:00', '18:00')).toMatchObject({ price_paise: 48000 });
    });
  });

  it('unlimited off-peak: off-peak free, peak at the plan discount', async () => {
    await as(db, 'postgres', async (tx) => {
      await addPlan(tx, 'unl', 'unlimited_offpeak', { peak_percent: 20 });
      await giveMembership(tx, 'unl');
      await actAs(tx, USERS.customer);
      expect(await hold(tx, day(1), '16:00', '18:00')).toMatchObject({ price_paise: 24000 });
    });
  });

  it('plans limited to other sports give no discount', async () => {
    await as(db, 'postgres', async (tx) => {
      await addPlan(
        tx,
        'tt',
        'percent_discount',
        { percent: 50 },
        `array['${SEED.venue}']::uuid[]`,
      );
      await giveMembership(tx, 'tt');
      await actAs(tx, USERS.customer);
      expect(await hold(tx, day(1), '10:00', '11:00')).toMatchObject({ price_paise: 30000 });
    });
  });

  it('a fully covered booking confirms without any payment', async () => {
    await as(db, 'postgres', async (tx) => {
      await giveMembership(tx, 'monthly');
      await actAs(tx, USERS.customer);
      const held = (await hold(tx, day(1), '10:00', '11:00')) as Hold;
      expect(await scalar(tx, `select public.pay_booking_with_wallet($1)`, [held.booking_id])).toBe(
        'confirmed',
      );
      expect(await scalar(tx, `select count(*)::int from public.payments`)).toBe(0);
    });
  });
});

describe('super membership (all sports)', () => {
  it('a badminton plan gives nothing on table tennis', async () => {
    await as(db, 'postgres', async (tx) => {
      await giveMembership(tx, 'monthly');
      await actAs(tx, USERS.customer);
      expect(await hold(tx, day(1), '10:00', '11:00', SEED.ttTable1)).toMatchObject({
        price_paise: 20000,
      });
    });
  });

  it('shares included hours across sports, with the overage pro-rated per slot', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(
        `update public.membership_plans set is_active = true where code = 'super_monthly'`,
      );
      await tx.query(`update public.pricing_rules set price_paise = 20000 where sport_id = $1`, [
        SEED.tableTennis,
      ]);
      const membership = await giveMembership(tx, 'super_monthly');
      // 9 of 10 included hours already played.
      await tx.query(
        `insert into public.bookings (user_id, resource_id, time_range, status, price_paise, membership_id, member_covered_minutes)
         values ($1, $2, tstzrange(now() - interval '3 days', now() - interval '3 days' + interval '9 hours'),
                 'completed', 0, $3, 540)`,
        [USERS.customer, SEED.court4, membership],
      );
      await actAs(tx, USERS.customer);
      // Last included hour on table tennis (2 x 30 min), then 30 min at half the hourly ₹270.
      expect(await hold(tx, day(1), '10:00', '11:30', SEED.ttTable1)).toMatchObject({
        price_paise: 13500,
      });
      // Badminton is covered by the same plan: overage ₹270/hr.
      expect(await hold(tx, day(1), '12:00', '13:00')).toMatchObject({ price_paise: 27000 });
    });
  });
});

describe('freeze', () => {
  it('pauses benefits, extends the plan and any queued renewal', async () => {
    await as(db, 'postgres', async (tx) => {
      const current = await giveMembership(tx, 'monthly');
      const renewal = await giveMembership(tx, 'monthly', { startOffset: 30 });
      await actAs(tx, USERS.customer);
      const freeze = (id: string, from: string, days: number) =>
        attempt(tx, `select public.freeze_membership($1, $2::date, $3)::text as end_date`, [
          id,
          from,
          days,
        ]);

      expect(errorOf(await freeze(current, today, 2))).toBe('freeze_invalid');
      expect(errorOf(await freeze(current, day(1), 8))).toBe('freeze_limit');
      const result = await freeze(current, day(1), 3);
      expect(result.ok && result.rows[0]).toEqual({ end_date: day(32) });
      expect(errorOf(await freeze(current, day(10), 1))).toBe('freeze_active');

      await actAs(tx, 'postgres');
      expect(
        await scalar(tx, `select start_date::text from public.memberships where id = $1`, [
          renewal,
        ]),
      ).toBe(day(33));
      expect(
        await scalar(tx, `select (private.membership_on($1, $2::date)).id`, [
          USERS.customer,
          day(2),
        ]),
      ).toBeNull();
      await actAs(tx, USERS.customer);
      expect(await hold(tx, day(2), '10:00', '11:00')).toMatchObject({ price_paise: 30000 });

      await actAs(tx, USERS.customer2);
      expect(errorOf(await freeze(current, day(5), 1))).toBe('forbidden');
    });
  });
});

describe('renewal reminders', () => {
  it('queues 7/3/1-day reminders once, and not after renewal', async () => {
    await as(db, 'postgres', async (tx) => {
      const ending = await giveMembership(tx, 'monthly', { startOffset: -23 });
      await tx.query(`update public.memberships set end_date = $2::date where id = $1`, [
        ending,
        day(7),
      ]);
      await giveMembership(tx, 'monthly', { user: USERS.customer2, startOffset: -25 });
      await tx.query(`update public.memberships set end_date = $2::date where user_id = $1`, [
        USERS.customer2,
        day(5),
      ]);
      expect(await scalar(tx, 'select public.queue_membership_reminders()')).toBe(1);
      await tx.query('select public.queue_membership_reminders()');
      const rows = await tx.query<{
        template: string;
        payload: { days_left: number; plan_hi: string };
      }>(
        `select template, payload from public.notifications where template = 'membership_expiring'`,
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]!.payload).toMatchObject({ days_left: 7, plan_hi: 'मासिक' });

      await tx.query(`update public.memberships set end_date = $2::date where id = $1`, [
        ending,
        day(3),
      ]);
      await giveMembership(tx, 'monthly', { startOffset: 4 });
      expect(await scalar(tx, 'select public.queue_membership_reminders()')).toBe(0);
    });
  });
});

describe('recurring weekly slots', () => {
  const tomorrowDow = async (tx: Transaction) =>
    (await scalar<number>(tx, `select extract(dow from $1::date)::int`, [day(1)]))!;

  it('books the next occurrence inside the member window, once', async () => {
    await as(db, 'postgres', async (tx) => {
      await giveMembership(tx, 'quarterly', { days: 90 });
      const dow = await tomorrowDow(tx);
      await actAs(tx, USERS.customer);
      const slot = await scalar<string>(
        tx,
        `select public.create_recurring_slot($1, $2, '07:00', '08:00')`,
        [SEED.court2, dow],
      );
      const bookings = await tx.query<{
        status: string;
        booking_type: string;
        price_paise: number;
        day: string;
      }>(
        `select status, booking_type, price_paise, (lower(time_range) at time zone 'Asia/Kolkata')::date::text as day
         from public.bookings where booking_type = 'recurring'`,
      );
      expect(bookings.rows).toEqual([
        { status: 'confirmed', booking_type: 'recurring', price_paise: 0, day: day(1) },
      ]);
      expect(
        errorOf(
          await attempt(tx, `select public.create_recurring_slot($1, $2, '09:00', '10:00')`, [
            SEED.court2,
            dow,
          ]),
        ),
      ).toBe('recurring_limit');

      await actAs(tx, 'postgres');
      expect(await scalar(tx, 'select public.generate_recurring_bookings()')).toBe(0);
      expect(
        await scalar(
          tx,
          `select count(*)::int from public.recurring_occurrences where recurring_slot_id = $1`,
          [slot],
        ),
      ).toBe(1);
    });
  });

  it('skips weeks that are blocked or cannot be paid, without charging', async () => {
    await as(db, 'postgres', async (tx) => {
      const membership = await giveMembership(tx, 'quarterly', { days: 90 });
      await tx.query(
        `insert into public.resource_blocks (resource_id, time_range, source)
         values ($1, tstzrange($2::timestamptz, $3::timestamptz), 'holiday')`,
        [SEED.court2, ist(day(1), '00:00'), ist(day(2), '00:00')],
      );
      const dow = await tomorrowDow(tx);
      await actAs(tx, USERS.customer);
      const slot = await scalar<string>(
        tx,
        `select public.create_recurring_slot($1, $2, '07:00', '08:00')`,
        [SEED.court2, dow],
      );
      await actAs(tx, 'postgres');
      expect(
        await scalar(
          tx,
          `select reason from public.recurring_occurrences where recurring_slot_id = $1`,
          [slot],
        ),
      ).toBe('unavailable');

      // Included hours used up and an empty wallet: the next week is skipped, not charged.
      await tx.query(`delete from public.recurring_occurrences`);
      await tx.query(`delete from public.resource_blocks`);
      await tx.query(
        `insert into public.bookings (user_id, resource_id, time_range, status, price_paise, membership_id, member_covered_minutes)
         values ($1, $2, tstzrange(now() - interval '3 days', now() - interval '3 days' + interval '24 hours'),
                 'completed', 0, $3, 1440)`,
        [USERS.customer, SEED.court4, membership],
      );
      await tx.query('select public.generate_recurring_bookings()');
      expect(
        await scalar(
          tx,
          `select reason from public.recurring_occurrences where recurring_slot_id = $1`,
          [slot],
        ),
      ).toBe('insufficient_wallet');
      expect(await scalar(tx, `select count(*)::int from public.wallet_transactions`)).toBe(0);
    });
  });

  it('is only for plans with the recurring add-on', async () => {
    await as(db, 'postgres', async (tx) => {
      await giveMembership(tx, 'monthly');
      await actAs(tx, USERS.customer);
      const result = await attempt(
        tx,
        `select public.create_recurring_slot($1, 1, '07:00', '08:00')`,
        [SEED.court2],
      );
      expect(errorOf(result)).toBe('recurring_not_allowed');
    });
  });
});

describe('membership RLS', () => {
  it('shows memberships to their owner and staff only', async () => {
    await as(db, 'postgres', async (tx) => {
      await giveMembership(tx, 'monthly');
      await actAs(tx, USERS.customer2);
      expect(await scalar(tx, 'select count(*)::int from public.memberships')).toBe(0);
      await actAs(tx, USERS.staff);
      expect(await scalar(tx, 'select count(*)::int from public.memberships')).toBe(1);
      await actAs(tx, USERS.customer);
      expect(
        errorOf(
          await attempt(
            tx,
            `insert into public.memberships (user_id, plan_id, status, price_paise, start_date, end_date)
             select $1, id, 'active', 1, current_date, current_date + 30 from public.membership_plans limit 1`,
            [USERS.customer],
          ),
        ),
      ).toMatch(/permission denied/);
    });
  });
});
