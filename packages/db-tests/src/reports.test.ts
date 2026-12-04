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
const ist = (date: string, time: string) => `${date}T${time}:00+05:30`;

/** Confirmed booking (as postgres) on court 1, optionally with a paid payment. */
async function booking(
  tx: Transaction,
  {
    user = USERS.customer as string,
    from = '10:00',
    to = '11:00',
    paid = 'razorpay' as string | null,
  } = {},
) {
  await actAs(tx, 'postgres');
  const id = (await scalar<string>(
    tx,
    `insert into public.bookings (user_id, resource_id, time_range, status, price_paise)
     values ($1, $2, tstzrange($3::timestamptz, $4::timestamptz), 'confirmed', 30000) returning id`,
    [user, SEED.court1, ist(today, from), ist(today, to)],
  ))!;
  if (paid) {
    await tx.query(
      `insert into public.payments (booking_id, user_id, amount_paise, method, status, idempotency_key,
                                    received_by, cash_session_id)
       values ($1, $2, 30000, $3, 'paid', gen_random_uuid()::text,
               case when $3 = 'razorpay' then null else $4::uuid end, null)`,
      [id, user, paid, USERS.staff],
    );
  }
  return id;
}

describe('admin_daily_report', () => {
  it('counts bookings, court minutes and money by channel for admins only', async () => {
    await as(db, 'postgres', async (tx) => {
      await booking(tx);
      await booking(tx, { from: '12:00', to: '13:00', paid: 'upi_counter' });
      await actAs(tx, USERS.admin);
      const row = (
        await tx.query<Record<string, number | string>>(
          `select * from public.admin_daily_report($1::date, $1::date)`,
          [today],
        )
      ).rows[0]!;
      expect(row).toMatchObject({
        bookings: 2,
        booked_minutes: 120,
        // Badminton 4x16h, table tennis 2x14h, snooker 12h, air hockey 12h, turf 7h; pool excluded.
        open_minutes: 4 * 960 + 2 * 840 + 720 + 720 + 420,
        online_paise: 30000,
        counter_paise: 30000,
        wallet_spent_paise: 0,
      });

      await actAs(tx, USERS.staff);
      expect(
        errorOf(
          await attempt(tx, `select * from public.admin_daily_report($1::date, $1::date)`, [today]),
        ),
      ).toBe('forbidden');
      await actAs(tx, USERS.admin);
      expect(
        errorOf(
          await attempt(tx, `select * from public.admin_daily_report($1::date, $1::date + 400)`, [
            today,
          ]),
        ),
      ).toBe('invalid_input');
    });
  });

  it('fills by hour of day', async () => {
    await as(db, 'postgres', async (tx) => {
      await booking(tx, { paid: null });
      await actAs(tx, USERS.admin);
      const ten = (
        await tx.query<{ booked_minutes: number; open_minutes: number }>(
          `select booked_minutes, open_minutes from public.admin_hourly_fill($1::date, $1::date)
           where hour = 10`,
          [today],
        )
      ).rows[0]!;
      // 10:00 is open for badminton (4), table tennis (2), snooker and air hockey.
      expect(ten).toEqual({ booked_minutes: 60, open_minutes: 8 * 60 });
    });
  });
});

describe('admin customers', () => {
  it('finds customers by phone digits or name, safely', async () => {
    await as(db, USERS.admin, async (tx) => {
      const byPhone = await tx.query<{ id: string }>(
        `select id from public.admin_find_customers('90000 00003')`,
      );
      expect(byPhone.rows.map((r) => r.id)).toEqual([USERS.customer]);
      const byName = await tx.query<{ id: string }>(
        `select id from public.admin_find_customers('customer two')`,
      );
      expect(byName.rows.map((r) => r.id)).toEqual([USERS.customer2]);
      expect((await tx.query(`select id from public.admin_find_customers('%')`)).rows).toHaveLength(
        0,
      );
      await actAs(tx, USERS.customer);
      expect(errorOf(await attempt(tx, `select * from public.admin_find_customers('')`))).toBe(
        'forbidden',
      );
    });
  });

  it('lets only admins adjust a wallet, never below zero', async () => {
    await as(db, USERS.admin, async (tx) => {
      expect(
        await scalar(tx, `select public.admin_adjust_wallet($1, 5000)`, [USERS.customer]),
      ).toBe(5000);
      expect(
        errorOf(
          await attempt(tx, `select public.admin_adjust_wallet($1, -9000)`, [USERS.customer]),
        ),
      ).toBe('insufficient_wallet');
      expect(
        errorOf(await attempt(tx, `select public.admin_adjust_wallet($1, 0)`, [USERS.customer])),
      ).toBe('invalid_amount');
      await actAs(tx, USERS.staff);
      expect(
        errorOf(await attempt(tx, `select public.admin_adjust_wallet($1, 100)`, [USERS.staff])),
      ).toBe('forbidden');
    });
  });
});

describe('referrals', () => {
  it('credits both people once, after the friend’s first completed booking', async () => {
    await as(db, 'postgres', async (tx) => {
      const code = await scalar<string>(
        tx,
        `select referral_code from public.profiles where id = $1`,
        [USERS.customer],
      );
      await actAs(tx, USERS.customer2);
      expect(errorOf(await attempt(tx, `select public.apply_referral_code('nope')`))).toBe(
        'referral_invalid',
      );
      expect(errorOf(await attempt(tx, `select public.apply_referral_code($1)`, [code]))).toBe(
        'ok',
      );
      expect(errorOf(await attempt(tx, `select public.apply_referral_code($1)`, [code]))).toBe(
        'referral_already_used',
      );
      await actAs(tx, USERS.customer);
      expect(errorOf(await attempt(tx, `select public.apply_referral_code($1)`, [code]))).toBe(
        'referral_invalid',
      );

      const first = await booking(tx, { user: USERS.customer2, paid: null });
      const second = await booking(tx, {
        user: USERS.customer2,
        from: '14:00',
        to: '15:00',
        paid: null,
      });
      await tx.query(`update public.bookings set status = 'completed' where id in ($1, $2)`, [
        first,
        second,
      ]);
      const balance = `select coalesce(sum(amount_paise), 0)::int from public.wallet_transactions where user_id = $1`;
      expect(await scalar(tx, balance, [USERS.customer])).toBe(5000);
      expect(await scalar(tx, balance, [USERS.customer2])).toBe(5000);
      expect(
        await scalar(
          tx,
          `select count(*)::int from public.notifications where template = 'referral_reward'`,
        ),
      ).toBe(2);
    });
  });

  it('cannot be used after a completed booking', async () => {
    await as(db, 'postgres', async (tx) => {
      const id = await booking(tx, { user: USERS.customer2, paid: null });
      await tx.query(`update public.bookings set status = 'completed' where id = $1`, [id]);
      const code = await scalar<string>(
        tx,
        `select referral_code from public.profiles where id = $1`,
        [USERS.customer],
      );
      await actAs(tx, USERS.customer2);
      expect(errorOf(await attempt(tx, `select public.apply_referral_code($1)`, [code]))).toBe(
        'referral_not_eligible',
      );
    });
  });
});

describe('membership paused notification', () => {
  it('is queued once per pause', async () => {
    await as(db, 'postgres', async (tx) => {
      const id = await scalar<string>(
        tx,
        `insert into public.memberships (user_id, plan_id, status, price_paise, start_date, end_date)
         select $1, id, 'active', price_paise, current_date, current_date + 29
         from public.membership_plans where code = 'monthly' returning id`,
        [USERS.customer],
      );
      const pause = `update public.memberships
        set freeze_from = current_date + 5, freeze_until = current_date + 9, end_date = current_date + 34
        where id = $1`;
      await tx.query(pause, [id]);
      await tx.query(`update public.memberships set frozen_days_used = 5 where id = $1`, [id]);
      const rows = await tx.query<{ payload: { freeze_until: string } }>(
        `select payload from public.notifications where template = 'membership_frozen'`,
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]!.payload.freeze_until).toBeTruthy();
    });
  });
});
