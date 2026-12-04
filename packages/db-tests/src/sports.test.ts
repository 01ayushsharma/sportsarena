import type { PGlite, Transaction } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { actAs, as, attempt, createTestDb, scalar, SEED, USERS } from './db';

let db: PGlite;
let tomorrow: string;

beforeAll(async () => {
  db = await createTestDb();
  tomorrow = (await scalar<string>(db, `select (private.local_today() + 1)::text`))!;
});

const errorOf = (result: Awaited<ReturnType<typeof attempt>>) => (result.ok ? 'ok' : result.error);
const ist = (date: string, time: string) => `${date}T${time}:00+05:30`;

const hold = (tx: Transaction, resource: string, from: string, to: string) =>
  attempt(tx, `select * from public.hold_booking($1, $2::timestamptz, $3::timestamptz)`, [
    resource,
    ist(tomorrow, from),
    ist(tomorrow, to),
  ]);

describe('exclusive sports (README §16 Phase 6: each sport bookable)', () => {
  it('table tennis books in 30-minute slots', async () => {
    await as(db, USERS.customer, async (tx) => {
      const grid = await scalar<number>(
        tx,
        `select count(*)::int from public.get_availability($1, $2::date) where bookable`,
        [SEED.tableTennis, tomorrow],
      );
      expect(grid).toBe(2 * 28);
      const half = await hold(tx, SEED.ttTable1, '10:00', '10:30');
      expect(half.ok && half.rows[0]).toMatchObject({ price_paise: 10000 });
      const hour = await hold(tx, SEED.ttTable1, '11:00', '12:00');
      expect(hour.ok && hour.rows[0]).toMatchObject({ price_paise: 20000 });
      expect(errorOf(await hold(tx, SEED.ttTable1, '12:15', '12:45'))).toBe('invalid_slot');
    });
  });

  it('turf follows its own evening hours and peak price', async () => {
    await as(db, USERS.customer, async (tx) => {
      expect(errorOf(await hold(tx, SEED.turfA, '10:00', '11:00'))).toBe('outside_hours');
      const evening = await hold(tx, SEED.turfA, '16:00', '18:00');
      expect(evening.ok && evening.rows[0]).toMatchObject({ price_paise: 80000 + 100000 });
    });
  });

  it('snooker and air hockey are bookable at their own slot lengths', async () => {
    await as(db, USERS.customer, async (tx) => {
      const snooker = await hold(tx, 'd0000000-0000-4000-8000-000000000003', '10:00', '11:00');
      expect(snooker.ok && snooker.rows[0]).toMatchObject({ price_paise: 20000 });
      const airHockey = await hold(tx, 'd0000000-0000-4000-8000-000000000004', '10:15', '10:30');
      expect(airHockey.ok && airHockey.rows[0]).toMatchObject({ price_paise: 5000 });
    });
  });
});

describe('pool sessions (capacity model, README §8.6)', () => {
  type Session = {
    session_id: string;
    capacity: number;
    seats_left: number;
    price_paise: number;
    audience: string;
  };
  const sessions = async (tx: Transaction) =>
    (
      await tx.query<Session>(`select * from public.get_session_availability($1, $2::date)`, [
        SEED.swimming,
        tomorrow,
      ])
    ).rows;
  const holdSeats = (tx: Transaction, session: string, seats: number, declaration = true) =>
    attempt(tx, `select * from public.hold_session_seats($1, $2, $3)`, [
      session,
      seats,
      declaration,
    ]);

  it('generates sessions from the weekly schedule', async () => {
    const rows = await as(db, 'anon', sessions);
    expect(rows.map((r) => [r.audience, r.capacity, r.seats_left, r.price_paise])).toEqual([
      ['adults', 20, 20, 15000],
      ['all', 20, 20, 15000],
      ['kids', 15, 15, 15000],
      ['women', 15, 15, 15000],
    ]);
  });

  it('sells seats at the counter, idempotently and within capacity', async () => {
    await as(db, USERS.staff, async (tx) => {
      const kids = (await sessions(tx)).find((s) => s.audience === 'kids')!;
      const sell = (seats: number, key: string, method = 'upi_counter') =>
        attempt(
          tx,
          `select * from public.sell_session_seats_at_counter($1, $2, 'Walk-in', null, $3, $4)`,
          [kids.session_id, seats, method, key],
        );
      expect(errorOf(await sell(2, 'c0', 'cash'))).toBe('no_open_cash_session');
      const first = await sell(12, 'c1');
      expect(first.ok && first.rows[0]).toMatchObject({ amount_paise: 180000 });
      const again = await sell(12, 'c1');
      expect(again.ok && again.rows[0]).toEqual(first.ok && first.rows[0]);
      expect(errorOf(await sell(4, 'c2'))).toBe('session_full');
      expect((await sessions(tx)).find((s) => s.session_id === kids.session_id)!.seats_left).toBe(
        3,
      );
      await actAs(tx, USERS.customer);
      expect(errorOf(await sell(1, 'c3'))).toBe('forbidden');
    });
  });

  it('sells seats up to capacity and never beyond', async () => {
    await as(db, USERS.customer, async (tx) => {
      const kids = (await sessions(tx)).find((s) => s.audience === 'kids')!;
      expect(errorOf(await holdSeats(tx, kids.session_id, 2, false))).toBe('declaration_required');
      const mine = await holdSeats(tx, kids.session_id, 10);
      expect(mine.ok && mine.rows[0]).toMatchObject({ price_paise: 150000 });
      await actAs(tx, USERS.customer2);
      expect(errorOf(await holdSeats(tx, kids.session_id, 6))).toBe('session_full');
      expect((await holdSeats(tx, kids.session_id, 5)).ok).toBe(true);
      expect((await sessions(tx)).find((s) => s.session_id === kids.session_id)!.seats_left).toBe(
        0,
      );
    });
  });

  it('frees seats when a hold expires and refunds late payers to the wallet', async () => {
    await as(db, USERS.customer, async (tx) => {
      const kids = (await sessions(tx)).find((s) => s.audience === 'kids')!;
      const mine = (await holdSeats(tx, kids.session_id, 15)) as {
        ok: true;
        rows: { booking_id: string }[];
      };
      await actAs(tx, 'postgres');
      await tx.query(`update public.bookings set hold_expires_at = now() - interval '1 second'`);
      await actAs(tx, USERS.customer2);
      expect((await holdSeats(tx, kids.session_id, 15)).ok).toBe(true);
      await actAs(tx, 'postgres');
      expect(
        await scalar(tx, `select public.settle_booking_payment($1, 225000)`, [
          mine.rows[0]!.booking_id,
        ]),
      ).toBe('refunded_to_wallet');
    });
  });

  it('confirms, checks in and cancels like any booking', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(`select public.wallet_post($1, 100000, 'referral')`, [USERS.customer]);
      await actAs(tx, USERS.customer);
      const all = (await sessions(tx)).find((s) => s.audience === 'all')!;
      const held = (await holdSeats(tx, all.session_id, 2)) as {
        ok: true;
        rows: { booking_id: string }[];
      };
      const id = held.rows[0]!.booking_id;
      expect(await scalar(tx, `select public.pay_booking_with_wallet($1)`, [id])).toBe('confirmed');
      expect(await scalar(tx, `select public.issue_checkin_token($1)`, [id])).toMatch(/\./);

      await actAs(tx, USERS.admin);
      expect(await scalar(tx, `select public.cancel_session($1)`, [all.session_id])).toBe(30000);
      await actAs(tx, USERS.customer);
      expect(await scalar(tx, 'select public.wallet_balance()')).toBe(100000);
      expect(errorOf(await holdSeats(tx, all.session_id, 1))).toBe('session_unavailable');
    });
  });

  it('refuses court-style bookings on the pool and sessions without a lifeguard', async () => {
    await as(db, 'postgres', async (tx) => {
      await actAs(tx, USERS.customer);
      expect(errorOf(await hold(tx, SEED.pool, '09:00', '09:45'))).toBe('use_sessions');
      const adults = (await sessions(tx)).find((s) => s.audience === 'adults')!;
      await actAs(tx, USERS.admin);
      await tx.query(`update public.sessions set lifeguard_name = null where id = $1`, [
        adults.session_id,
      ]);
      await actAs(tx, USERS.customer);
      expect(errorOf(await holdSeats(tx, adults.session_id, 1))).toBe('lifeguard_required');
      expect((await sessions(tx)).find((s) => s.session_id === adults.session_id)!).toMatchObject({
        seats_left: 20,
      });
    });
  });

  it('only admins manage schedules; customers cannot cancel sessions', async () => {
    await as(db, USERS.customer, async (tx) => {
      const insert = await attempt(
        tx,
        `insert into public.session_schedule (resource_id, day_of_week, start_time, end_time, capacity)
         values ($1, 1, '20:00', '20:45', 10)`,
        [SEED.pool],
      );
      expect(errorOf(insert)).toMatch(/row-level security/);
      const any = (await sessions(tx))[0]!;
      expect(errorOf(await attempt(tx, `select public.cancel_session($1)`, [any.session_id]))).toBe(
        'forbidden',
      );
    });
  });
});
