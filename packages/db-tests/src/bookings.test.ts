import type { PGlite, Transaction } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { actAs, as, attempt, createTestDb, scalar, SEED, USERS } from './db';

let db: PGlite;
let tomorrow: string;
let dayAfter: string;
let tooFar: string;

beforeAll(async () => {
  db = await createTestDb();
  const day = async (offset: number) =>
    (await scalar<string>(
      db,
      `select ((now() at time zone 'Asia/Kolkata')::date + $1::int)::text`,
      [offset],
    ))!;
  tomorrow = await day(1);
  dayAfter = await day(2);
  tooFar = await day(3);
});

const ist = (date: string, time: string) => `${date}T${time}:00+05:30`;

const hold = (tx: Transaction, resource: string, date: string, from: string, to: string) =>
  attempt(tx, `select * from public.hold_booking($1, $2::timestamptz, $3::timestamptz)`, [
    resource,
    ist(date, from),
    ist(date, to),
  ]);

async function holdOk(tx: Transaction, resource: string, date: string, from: string, to: string) {
  const result = await hold(tx, resource, date, from, to);
  if (!result.ok) throw new Error(`hold failed: ${result.error}`);
  return result.rows[0] as { booking_id: string; price_paise: number; hold_expires_at: string };
}

const errorOf = (result: Awaited<ReturnType<typeof attempt>>) => (result.ok ? 'ok' : result.error);

describe('get_availability', () => {
  it('returns every slot of every court with the caller price', async () => {
    const { rows } = await db.query<{
      status: string;
      price_paise: number;
      daypart: string;
      bookable: boolean;
    }>(`select * from public.get_availability($1, $2::date)`, [SEED.badminton, tomorrow]);
    expect(rows).toHaveLength(16 * 4);
    expect(rows.every((r) => r.status === 'free' && r.price_paise === 30000 && r.bookable)).toBe(
      true,
    );
    expect(rows.filter((r) => r.daypart === 'peak')).toHaveLength(3 * 4);
  });

  it('marks dates beyond the non-member window as not bookable', async () => {
    const { rows } = await db.query<{ bookable: boolean }>(
      `select bookable from public.get_availability($1, $2::date)`,
      [SEED.badminton, tooFar],
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => r.bookable)).toBe(false);
  });

  it('is callable anonymously and reveals no customer details', async () => {
    const columns = await as(db, 'anon', async (tx) => {
      const { fields } = await tx.query(`select * from public.get_availability($1, $2::date)`, [
        SEED.badminton,
        tomorrow,
      ]);
      return fields.map((f) => f.name);
    });
    expect(columns).toEqual([
      'resource_id',
      'starts_at',
      'ends_at',
      'status',
      'price_paise',
      'daypart',
      'bookable',
    ]);
  });
});

describe('hold_booking', () => {
  it('holds a slot for 5 minutes at the resolved price', async () => {
    await as(db, USERS.customer, async (tx) => {
      const held = await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      expect(held.price_paise).toBe(30000);
      const minutes = await scalar<number>(
        tx,
        `select round(extract(epoch from (hold_expires_at - now())) / 60)::int from public.bookings where id = $1`,
        [held.booking_id],
      );
      expect(minutes).toBe(5);
      const status = await scalar(
        tx,
        `select status from public.get_availability($1, $2::date)
         where resource_id = $3 and starts_at = $4::timestamptz`,
        [SEED.badminton, tomorrow, SEED.court1, ist(tomorrow, '10:00')],
      );
      expect(status).toBe('held');
    });
  });

  it('sums slot prices for multi-slot bookings across day-parts', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(
        `update public.pricing_rules set price_paise = 25000 where daypart = 'offpeak'`,
      );
      await actAs(tx, USERS.customer);
      const held = await holdOk(tx, SEED.court1, tomorrow, '16:00', '18:00');
      expect(held.price_paise).toBe(25000 + 30000);
    });
  });

  it('lets exactly one of two customers hold the same court and time', async () => {
    await as(db, USERS.customer, async (tx) => {
      await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      await actAs(tx, USERS.customer2);
      expect(errorOf(await hold(tx, SEED.court1, tomorrow, '10:00', '11:00'))).toBe(
        'slot_unavailable',
      );
      expect(errorOf(await hold(tx, SEED.court1, tomorrow, '10:30', '11:30'))).not.toBe('ok');
      expect((await hold(tx, SEED.court1, tomorrow, '11:00', '12:00')).ok).toBe(true);
      expect((await hold(tx, SEED.court2, tomorrow, '10:00', '11:00')).ok).toBe(true);
    });
  });

  it('enforces the double-booking guard even for direct inserts', async () => {
    await expect(
      as(db, 'postgres', async (tx) => {
        const insert = `insert into public.bookings (user_id, resource_id, time_range, status, price_paise)
                        values ($1, $2, tstzrange($3::timestamptz, $4::timestamptz), 'confirmed', 30000)`;
        await tx.query(insert, [
          USERS.customer,
          SEED.court1,
          ist(tomorrow, '10:00'),
          ist(tomorrow, '11:00'),
        ]);
        await tx.query(insert, [
          USERS.customer2,
          SEED.court1,
          ist(tomorrow, '10:30'),
          ist(tomorrow, '11:30'),
        ]);
      }),
    ).rejects.toThrow(/bookings_no_overlap/);
  });

  it('frees a slot once its hold expires, even before the sweeper runs', async () => {
    await as(db, USERS.customer, async (tx) => {
      const held = await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      await actAs(tx, 'postgres');
      await tx.query(
        `update public.bookings set hold_expires_at = now() - interval '1 second' where id = $1`,
        [held.booking_id],
      );
      const status = await scalar(
        tx,
        `select status from public.get_availability($1, $2::date) where resource_id = $3 and starts_at = $4::timestamptz`,
        [SEED.badminton, tomorrow, SEED.court1, ist(tomorrow, '10:00')],
      );
      expect(status).toBe('free');
      await actAs(tx, USERS.customer2);
      expect((await hold(tx, SEED.court1, tomorrow, '10:00', '11:00')).ok).toBe(true);
      await actAs(tx, 'postgres');
      expect(
        await scalar(tx, `select status from public.bookings where id = $1`, [held.booking_id]),
      ).toBe('expired');
    });
  });

  it('expire_stale_holds sweeps old holds', async () => {
    await as(db, USERS.customer, async (tx) => {
      const held = await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      await actAs(tx, 'postgres');
      await tx.query(
        `update public.bookings set hold_expires_at = now() - interval '1 minute' where id = $1`,
        [held.booking_id],
      );
      expect(await scalar(tx, 'select public.expire_stale_holds()')).toBe(1);
    });
  });

  it('rejects invalid, closed, past and out-of-window slots', async () => {
    await as(db, USERS.customer, async (tx) => {
      expect(errorOf(await hold(tx, SEED.court1, tomorrow, '10:30', '11:30'))).toBe('invalid_slot');
      expect(errorOf(await hold(tx, SEED.court1, tomorrow, '10:00', '10:30'))).toBe('invalid_slot');
      expect(errorOf(await hold(tx, SEED.court1, tomorrow, '21:00', '23:00'))).toBe(
        'outside_hours',
      );
      expect(errorOf(await hold(tx, SEED.court1, tomorrow, '05:00', '06:00'))).toBe(
        'outside_hours',
      );
      expect(errorOf(await hold(tx, SEED.court1, tooFar, '10:00', '11:00'))).toBe('window_closed');
      expect((await hold(tx, SEED.court1, dayAfter, '10:00', '11:00')).ok).toBe(true);
      const yesterday = (await scalar<string>(
        tx,
        `select ((now() at time zone 'Asia/Kolkata')::date - 1)::text`,
      ))!;
      expect(errorOf(await hold(tx, SEED.court1, yesterday, '10:00', '11:00'))).toBe('in_past');
    });
  });

  it('enforces the daily hour limit and the active-hold limit from app_settings', async () => {
    await as(db, USERS.customer, async (tx) => {
      await holdOk(tx, SEED.court1, tomorrow, '10:00', '12:00');
      expect(errorOf(await hold(tx, SEED.court2, tomorrow, '14:00', '15:00'))).toBe('daily_limit');
      await holdOk(tx, SEED.court2, dayAfter, '10:00', '11:00');
      expect(errorOf(await hold(tx, SEED.court2, dayAfter, '12:00', '13:00'))).toBe(
        'too_many_holds',
      );
    });
  });

  it('blocks restricted accounts and anonymous callers', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(`update public.profiles set status = 'restricted' where id = $1`, [
        USERS.customer,
      ]);
      await actAs(tx, USERS.customer);
      expect(errorOf(await hold(tx, SEED.court1, tomorrow, '10:00', '11:00'))).toBe(
        'account_restricted',
      );
      await actAs(tx, 'anon');
      expect(errorOf(await hold(tx, SEED.court1, tomorrow, '10:00', '11:00'))).toMatch(
        /permission denied/,
      );
    });
  });

  it('keeps blocks and bookings from overlapping in either direction', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(
        `insert into public.resource_blocks (resource_id, time_range, source) values ($1, tstzrange($2::timestamptz, $3::timestamptz), 'batch')`,
        [SEED.court1, ist(tomorrow, '17:00'), ist(tomorrow, '19:00')],
      );
      await actAs(tx, USERS.customer);
      expect(errorOf(await hold(tx, SEED.court1, tomorrow, '18:00', '19:00'))).toBe(
        'slot_unavailable',
      );
      const held = await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      await actAs(tx, 'postgres');
      const blockOverBooking = await attempt(
        tx,
        `insert into public.resource_blocks (resource_id, time_range) values ($1, tstzrange($2::timestamptz, $3::timestamptz))`,
        [SEED.court1, ist(tomorrow, '10:00'), ist(tomorrow, '12:00')],
      );
      expect(errorOf(blockOverBooking)).toMatch(/overlaps an active booking/);
      expect(held.booking_id).toBeTruthy();
    });
  });
});

describe('bookings RLS', () => {
  it('shows customers only their own bookings and staff all of them', async () => {
    await as(db, USERS.customer, async (tx) => {
      await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      await actAs(tx, USERS.customer2);
      expect(await scalar(tx, 'select count(*)::int from public.bookings')).toBe(0);
      await actAs(tx, USERS.staff);
      expect(await scalar(tx, 'select count(*)::int from public.bookings')).toBe(1);
    });
  });

  it('forbids direct writes to bookings, payments and the wallet', async () => {
    await as(db, USERS.customer, async (tx) => {
      const insertBooking = await attempt(
        tx,
        `insert into public.bookings (user_id, resource_id, time_range, status, price_paise) values ($1, $2, tstzrange(now() + interval '1 day', now() + interval '25 hours'), 'confirmed', 0)`,
        [USERS.customer, SEED.court1],
      );
      expect(errorOf(insertBooking)).toMatch(/permission denied/);
      const credit = await attempt(
        tx,
        `insert into public.wallet_transactions (user_id, amount_paise, reason, balance_after) values ($1, 100000, 'refund', 100000)`,
        [USERS.customer],
      );
      expect(errorOf(credit)).toMatch(/permission denied/);
      expect(
        errorOf(
          await attempt(tx, `select public.wallet_post($1, 100000, 'refund')`, [USERS.customer]),
        ),
      ).toMatch(/permission denied/);
      expect(
        errorOf(await attempt(tx, `select public.confirm_razorpay_payment('order_x', 'pay_x', 1)`)),
      ).toMatch(/permission denied/);
    });
  });
});

describe('FIRST10 coupon', () => {
  const apply = (tx: Transaction, booking: string, code: string | null) =>
    attempt(tx, `select * from public.apply_coupon($1, $2)`, [booking, code]);

  it('gives 10% off the first booking', async () => {
    await as(db, USERS.customer, async (tx) => {
      const held = await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      const result = await apply(tx, held.booking_id, ' first10 ');
      expect(result.ok && result.rows[0]).toEqual({
        price_paise: 30000,
        discount_paise: 3000,
        final_paise: 27000,
      });
      const cleared = await apply(tx, held.booking_id, null);
      expect(cleared.ok && cleared.rows[0]).toMatchObject({
        discount_paise: 0,
        final_paise: 30000,
      });
    });
  });

  it('caps the discount at ₹100', async () => {
    await as(db, USERS.customer, async (tx) => {
      const held = await holdOk(tx, SEED.court1, tomorrow, '10:00', '12:00');
      await actAs(tx, 'postgres');
      await tx.query(`update public.bookings set price_paise = 200000 where id = $1`, [
        held.booking_id,
      ]);
      await actAs(tx, USERS.customer);
      const result = await apply(tx, held.booking_id, 'FIRST10');
      expect(result.ok && result.rows[0]).toMatchObject({ discount_paise: 10000 });
    });
  });

  it('cannot be redeemed twice by the same user', async () => {
    await as(db, USERS.customer, async (tx) => {
      const first = await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      const second = await holdOk(tx, SEED.court2, dayAfter, '10:00', '11:00');
      expect((await apply(tx, first.booking_id, 'FIRST10')).ok).toBe(true);
      expect(errorOf(await apply(tx, second.booking_id, 'FIRST10'))).toBe('coupon_used');

      await actAs(tx, 'postgres');
      await tx.query(`select public.wallet_post($1, 100000, 'admin_adjustment')`, [USERS.customer]);
      await actAs(tx, USERS.customer);
      expect(
        await scalar(tx, `select public.pay_booking_with_wallet($1)`, [first.booking_id]),
      ).toBe('confirmed');
      expect(errorOf(await apply(tx, second.booking_id, 'FIRST10'))).toBe('coupon_not_eligible');
      expect(await scalar(tx, `select count(*)::int from public.coupon_redemptions`)).toBe(1);
    });
  });

  it('rejects unknown codes', async () => {
    await as(db, USERS.customer, async (tx) => {
      const held = await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      expect(errorOf(await apply(tx, held.booking_id, 'NOPE'))).toBe('coupon_invalid');
    });
  });
});

describe('Razorpay payments', () => {
  async function prepare(tx: Transaction, booking: string, order: string) {
    const prepared = await attempt(tx, `select * from public.prepare_online_payment($1)`, [
      booking,
    ]);
    if (!prepared.ok) throw new Error(prepared.error);
    const payment = prepared.rows[0] as { payment_id: string; amount_paise: number };
    await actAs(tx, 'postgres');
    await tx.query(`select public.attach_razorpay_order($1, $2)`, [payment.payment_id, order]);
    return payment;
  }

  it('confirms only via the webhook function and ignores duplicate webhooks', async () => {
    await as(db, USERS.customer, async (tx) => {
      const held = await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      const payment = await prepare(tx, held.booking_id, 'order_1');
      expect(payment.amount_paise).toBe(30000);
      const confirm = `select public.confirm_razorpay_payment('order_1', 'pay_1', 30000)`;
      expect(await scalar(tx, confirm)).toBe('confirmed');
      expect(await scalar(tx, confirm)).toBe('duplicate');
      const booking = (
        await tx.query<{ status: string; qr_secret: string; hold_expires_at: string | null }>(
          `select status, qr_secret, hold_expires_at from public.bookings where id = $1`,
          [held.booking_id],
        )
      ).rows[0]!;
      expect(booking.status).toBe('confirmed');
      expect(booking.qr_secret).toMatch(/^\d{6}$/);
      expect(booking.hold_expires_at).toBeNull();
      expect(
        await scalar(tx, `select count(*)::int from public.payments where status = 'paid'`),
      ).toBe(1);
    });
  });

  it('reuses the pending order when checkout is retried', async () => {
    await as(db, USERS.customer, async (tx) => {
      const held = await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      const first = await prepare(tx, held.booking_id, 'order_r');
      await actAs(tx, USERS.customer);
      const again = await attempt(tx, `select * from public.prepare_online_payment($1)`, [
        held.booking_id,
      ]);
      expect(again.ok && again.rows[0]).toMatchObject({
        payment_id: first.payment_id,
        razorpay_order_id: 'order_r',
      });
    });
  });

  it('rejects amount mismatches and unknown orders', async () => {
    await as(db, USERS.customer, async (tx) => {
      const held = await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      await prepare(tx, held.booking_id, 'order_2');
      expect(
        errorOf(
          await attempt(tx, `select public.confirm_razorpay_payment('order_2', 'pay_2', 100)`),
        ),
      ).toBe('payment_mismatch');
      expect(
        errorOf(await attempt(tx, `select public.confirm_razorpay_payment('nope', 'pay_3', 100)`)),
      ).toBe('payment_mismatch');
    });
  });

  it('credits the wallet when a late payment arrives after the slot was taken', async () => {
    await as(db, USERS.customer, async (tx) => {
      const held = await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      await prepare(tx, held.booking_id, 'order_late');
      await tx.query(
        `update public.bookings set hold_expires_at = now() - interval '1 second' where id = $1`,
        [held.booking_id],
      );
      await actAs(tx, USERS.customer2);
      await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      await actAs(tx, 'postgres');
      expect(
        await scalar(tx, `select public.confirm_razorpay_payment('order_late', 'pay_late', 30000)`),
      ).toBe('refunded_to_wallet');
      expect(
        await scalar(
          tx,
          `select sum(amount_paise)::int from public.wallet_transactions where user_id = $1`,
          [USERS.customer],
        ),
      ).toBe(30000);
    });
  });

  it('confirms a late payment if the slot is still free', async () => {
    await as(db, USERS.customer, async (tx) => {
      const held = await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      await prepare(tx, held.booking_id, 'order_free');
      await tx.query(`update public.bookings set status = 'expired' where id = $1`, [
        held.booking_id,
      ]);
      expect(
        await scalar(tx, `select public.confirm_razorpay_payment('order_free', 'pay_free', 30000)`),
      ).toBe('confirmed');
    });
  });
});

describe('wallet', () => {
  it('pays for a booking and refuses to go negative', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(`select public.wallet_post($1, 40000, 'referral')`, [USERS.customer]);
      await actAs(tx, USERS.customer);
      const first = await holdOk(tx, SEED.court1, tomorrow, '10:00', '11:00');
      expect(
        await scalar(tx, `select public.pay_booking_with_wallet($1)`, [first.booking_id]),
      ).toBe('confirmed');
      expect(await scalar(tx, `select public.wallet_balance()`)).toBe(10000);
      const second = await holdOk(tx, SEED.court1, dayAfter, '10:00', '11:00');
      expect(
        errorOf(
          await attempt(tx, `select public.pay_booking_with_wallet($1)`, [second.booking_id]),
        ),
      ).toBe('insufficient_wallet');
    });
  });

  it('is append-only and private', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(`select public.wallet_post($1, 5000, 'referral')`, [USERS.customer]);
      expect(
        errorOf(await attempt(tx, `update public.wallet_transactions set amount_paise = 1`)),
      ).toMatch(/append-only/);
      expect(errorOf(await attempt(tx, `delete from public.wallet_transactions`))).toMatch(
        /append-only/,
      );
      await actAs(tx, USERS.customer2);
      expect(await scalar(tx, 'select count(*)::int from public.wallet_transactions')).toBe(0);
      expect(errorOf(await attempt(tx, `select public.wallet_balance($1)`, [USERS.customer]))).toBe(
        'forbidden',
      );
    });
  });
});

describe('cancel_booking', () => {
  async function confirmedBooking(tx: Transaction, startsIn: string) {
    await actAs(tx, 'postgres');
    const id = await scalar<string>(
      tx,
      `insert into public.bookings (user_id, resource_id, time_range, status, price_paise, qr_secret)
       values ($1, $2, tstzrange(now() + $3::interval, now() + $3::interval + interval '1 hour'), 'confirmed', 30000, '123456')
       returning id`,
      [USERS.customer, SEED.court3, startsIn],
    );
    await tx.query(
      `insert into public.payments (booking_id, user_id, amount_paise, method, status, idempotency_key)
       values ($1, $2, 30000, 'razorpay', 'paid', $3)`,
      [id, USERS.customer, `test:${id}`],
    );
    await actAs(tx, USERS.customer);
    return id!;
  }

  it('refunds to the wallet when cancelled at least 4 hours before', async () => {
    await as(db, USERS.customer, async (tx) => {
      const id = await confirmedBooking(tx, '5 hours');
      expect(await scalar(tx, `select public.cancel_booking($1, 'plans changed')`, [id])).toBe(
        30000,
      );
      expect(await scalar(tx, `select public.wallet_balance()`)).toBe(30000);
      expect(await scalar(tx, `select status from public.bookings where id = $1`, [id])).toBe(
        'cancelled',
      );
    });
  });

  it('gives no refund inside 4 hours unless an admin overrides', async () => {
    await as(db, USERS.customer, async (tx) => {
      const late = await confirmedBooking(tx, '2 hours');
      expect(await scalar(tx, `select public.cancel_booking($1)`, [late])).toBe(0);
      expect(
        errorOf(await attempt(tx, `select public.cancel_booking($1, null, true)`, [late])),
      ).toBe('forbidden');

      const other = await confirmedBooking(tx, '3 hours');
      await actAs(tx, USERS.admin);
      expect(await scalar(tx, `select public.cancel_booking($1, 'rain', true)`, [other])).toBe(
        30000,
      );
    });
  });

  it('stops other customers from cancelling', async () => {
    await as(db, USERS.customer, async (tx) => {
      const id = await confirmedBooking(tx, '5 hours');
      await actAs(tx, USERS.customer2);
      expect(errorOf(await attempt(tx, `select public.cancel_booking($1)`, [id]))).toBe(
        'forbidden',
      );
    });
  });
});

describe('walk-in bookings and cash sessions', () => {
  const walkIn = (tx: Transaction, from: string, to: string, method: string, key: string) =>
    attempt(
      tx,
      `select * from public.create_walk_in_booking($1, $2::timestamptz, $3::timestamptz, 'Ravi', '+919812345678', $4, $5)`,
      [SEED.court2, ist(tomorrow, from), ist(tomorrow, to), method, key],
    );

  it('requires staff and an open cash session for cash', async () => {
    await as(db, USERS.customer, async (tx) => {
      expect(errorOf(await walkIn(tx, '10:00', '11:00', 'cash', 'k0'))).toBe('forbidden');
      await actAs(tx, USERS.staff);
      expect(errorOf(await walkIn(tx, '10:00', '11:00', 'cash', 'k1'))).toBe(
        'no_open_cash_session',
      );
      expect((await walkIn(tx, '10:00', '11:00', 'upi_counter', 'k2')).ok).toBe(true);
    });
  });

  it('records cash, is idempotent, and reconciles the session', async () => {
    await as(db, USERS.staff, async (tx) => {
      await tx.query(`select public.open_cash_session(50000)`);
      expect(errorOf(await attempt(tx, `select public.open_cash_session(0)`))).toBe(
        'cash_session_open',
      );

      const first = await walkIn(tx, '10:00', '11:00', 'cash', 'tap-1');
      const replay = await walkIn(tx, '10:00', '11:00', 'cash', 'tap-1');
      expect(first.ok && replay.ok && replay.rows[0]).toEqual(first.ok && first.rows[0]);
      await walkIn(tx, '12:00', '13:00', 'cash', 'tap-2');
      expect(
        await scalar(
          tx,
          `select count(*)::int from public.bookings where booking_type = 'walk_in'`,
        ),
      ).toBe(2);

      const closed = await attempt(
        tx,
        `select * from public.close_cash_session(105000, 'short by 5')`,
      );
      expect(closed.ok && closed.rows[0]).toEqual({
        expected_cash_paise: 50000 + 2 * 30000,
        counted_cash_paise: 105000,
        variance_paise: -5000,
      });

      await actAs(tx, 'postgres');
      expect(
        errorOf(
          await attempt(tx, `update public.payments set amount_paise = 1 where method = 'cash'`),
        ),
      ).toBe('cash_session_closed');
      expect(errorOf(await attempt(tx, `delete from public.payments where method = 'cash'`))).toBe(
        'cash_session_closed',
      );
    });
  });
});
