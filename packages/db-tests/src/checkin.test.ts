import type { PGlite, Transaction } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { actAs, as, attempt, createTestDb, scalar, SEED, USERS } from './db';

let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
});

const errorOf = (result: Awaited<ReturnType<typeof attempt>>) => (result.ok ? 'ok' : result.error);

/** Confirmed booking (inserted as postgres) starting `startsIn` from now, e.g. '10 minutes', '-20 minutes'. */
async function booking(
  tx: Transaction,
  startsIn: string,
  {
    user = USERS.customer as string | null,
    court = SEED.court1 as string,
    status = 'confirmed',
    code = '482913',
    createdAgo = '0 seconds',
  } = {},
) {
  await actAs(tx, 'postgres');
  return (await scalar<string>(
    tx,
    `insert into public.bookings
       (user_id, customer_name, customer_phone, resource_id, time_range, status, price_paise,
        qr_secret, booking_type, created_at, hold_expires_at)
     values ($1, case when $1::uuid is null then 'Ravi Walkin' end,
             case when $1::uuid is null then '+919812345678' end, $2,
             tstzrange(now() + $3::interval, now() + $3::interval + interval '1 hour'), $4, 30000,
             $5, case when $1::uuid is null then 'walk_in' else 'online' end, now() - $6::interval,
             case when $4 = 'held' then now() + interval '5 minutes' end)
     returning id`,
    [user, court, startsIn, status, code, createdAgo],
  ))!;
}

type CheckIn = { result: string; booking_id: string | null; customer_name: string | null };

async function verify(tx: Transaction, token: string, scannedAt: string | null = null) {
  const { rows } = await tx.query<CheckIn>(
    `select * from public.verify_checkin_token($1, $2::timestamptz)`,
    [token, scannedAt],
  );
  return rows[0]!;
}

async function tokenFor(tx: Transaction, bookingId: string) {
  await actAs(tx, USERS.customer);
  return (await scalar<string>(tx, `select public.issue_checkin_token($1)`, [bookingId]))!;
}

describe('QR check-in', () => {
  it('issues a signed token only to the owner of a confirmed booking', async () => {
    await as(db, 'postgres', async (tx) => {
      const id = await booking(tx, '10 minutes');
      const held = await booking(tx, '3 hours', { court: SEED.court2, status: 'held' });
      const token = await tokenFor(tx, id);
      expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
      const payload = JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString());
      expect(payload).toMatchObject({ bid: id, uid: USERS.customer, rid: SEED.court1, v: 1 });
      expect(payload.exp - payload.nbf).toBe(30 * 60);

      expect(errorOf(await attempt(tx, `select public.issue_checkin_token($1)`, [held]))).toBe(
        'checkin_not_allowed',
      );
      await actAs(tx, USERS.customer2);
      expect(errorOf(await attempt(tx, `select public.issue_checkin_token($1)`, [id]))).toBe(
        'forbidden',
      );
    });
  });

  it('checks in once, then rejects the same QR', async () => {
    await as(db, 'postgres', async (tx) => {
      const id = await booking(tx, '10 minutes');
      const token = await tokenFor(tx, id);
      await actAs(tx, USERS.staff);
      expect(await verify(tx, token)).toMatchObject({
        result: 'checked_in',
        booking_id: id,
        customer_name: 'Customer One',
      });
      expect((await verify(tx, token)).result).toBe('already_checked_in');
      expect(await scalar(tx, `select status from public.bookings where id = $1`, [id])).toBe(
        'checked_in',
      );
      const log = await tx.query<{ method: string; result: string; scanned_by: string }>(
        `select method, result, scanned_by from public.check_ins order by created_at, result desc`,
      );
      expect(log.rows).toHaveLength(2);
      expect(log.rows.every((r) => r.method === 'qr' && r.scanned_by === USERS.staff)).toBe(true);
    });
  });

  it('rejects forged, tampered and malformed tokens and logs them', async () => {
    await as(db, 'postgres', async (tx) => {
      const id = await booking(tx, '10 minutes');
      const token = await tokenFor(tx, id);
      const [body, sig] = token.split('.') as [string, string];
      const forgedBody = Buffer.from(
        JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), bid: id }),
      ).toString('base64url');
      await actAs(tx, USERS.staff);
      for (const bad of [
        `${forgedBody}x.${sig}`,
        `${body}.${sig.slice(0, -2)}AA`,
        'not-a-token',
        '',
        `${body}.${sig}.extra`,
      ]) {
        expect((await verify(tx, bad)).result).toBe('invalid_token');
      }
      expect(
        await scalar(
          tx,
          `select count(*)::int from public.check_ins where result = 'invalid_token'`,
        ),
      ).toBe(5);
      expect(await scalar(tx, `select status from public.bookings where id = $1`, [id])).toBe(
        'confirmed',
      );
    });
  });

  it('only works inside the time window', async () => {
    await as(db, 'postgres', async (tx) => {
      const early = await booking(tx, '1 hour');
      const late = await booking(tx, '-20 minutes', { court: SEED.court2 });
      const earlyToken = await tokenFor(tx, early);
      const lateToken = await tokenFor(tx, late);
      await actAs(tx, USERS.staff);
      expect((await verify(tx, earlyToken)).result).toBe('too_early');
      expect((await verify(tx, lateToken)).result).toBe('too_late');
    });
  });

  it('accepts offline-queued scans by their scan time, within limits', async () => {
    await as(db, 'postgres', async (tx) => {
      const id = await booking(tx, '-30 minutes');
      const token = await tokenFor(tx, id);
      await actAs(tx, USERS.staff);
      const scannedAt = (await scalar<string>(tx, `select (now() - interval '25 minutes')::text`))!;
      expect((await verify(tx, token, scannedAt)).result).toBe('checked_in');
      const tooOld = await attempt(
        tx,
        `select * from public.verify_checkin_token($1, now() - interval '13 hours')`,
        [token],
      );
      expect(errorOf(tooOld)).toBe('invalid_input');
    });
  });

  it('is staff-only', async () => {
    await as(db, 'postgres', async (tx) => {
      const id = await booking(tx, '10 minutes');
      const token = await tokenFor(tx, id);
      expect(
        errorOf(await attempt(tx, `select * from public.verify_checkin_token($1)`, [token])),
      ).toBe('forbidden');
      expect(errorOf(await attempt(tx, `select * from public.check_in_booking($1)`, [id]))).toBe(
        'forbidden',
      );
      expect(await scalar(tx, 'select count(*)::int from public.check_ins')).toBe(0);
    });
  });
});

describe('manual check-in and search', () => {
  it('finds today’s bookings by code, phone digits or name and checks in manually', async () => {
    await as(db, 'postgres', async (tx) => {
      const online = await booking(tx, '10 minutes', { code: '111222' });
      const walkIn = await booking(tx, '10 minutes', {
        user: null,
        court: SEED.court2,
        code: '333444',
      });
      await actAs(tx, USERS.staff);
      // The booking's own local date, so the test also passes when run just before midnight IST.
      const day = await scalar<string>(
        tx,
        `select ((now() + interval '10 minutes') at time zone 'Asia/Kolkata')::date::text`,
      );
      const find = async (q: string) =>
        (
          await tx.query<{ booking_id: string }>(
            `select * from public.find_checkin_bookings($1, $2::date)`,
            [q, day],
          )
        ).rows.map((r) => r.booking_id);

      expect(await find('111222')).toEqual([online]);
      expect(await find('0003')).toEqual([online]);
      expect(await find('98123 45678')).toEqual([walkIn]);
      expect(await find('ravi')).toEqual([walkIn]);
      expect(await find('%')).toEqual([]);
      expect((await find('')).sort()).toEqual([online, walkIn].sort());

      const { rows } = await tx.query<CheckIn>(`select * from public.check_in_booking($1)`, [
        walkIn,
      ]);
      expect(rows[0]).toMatchObject({ result: 'checked_in', customer_name: 'Ravi Walkin' });
      expect(
        await scalar(tx, `select method from public.check_ins where booking_id = $1`, [walkIn]),
      ).toBe('manual');
    });
  });

  it('is not available to customers', async () => {
    await as(db, USERS.customer, async (tx) => {
      expect(errorOf(await attempt(tx, `select * from public.find_checkin_bookings('')`))).toBe(
        'forbidden',
      );
      expect(errorOf(await attempt(tx, `select * from public.check_ins`))).toBe('ok');
      expect(await scalar(tx, 'select count(*)::int from public.check_ins')).toBe(0);
    });
  });
});

describe('no-shows', () => {
  it('can only be marked after the grace period and only for confirmed bookings', async () => {
    await as(db, 'postgres', async (tx) => {
      const soon = await booking(tx, '-10 minutes');
      const missed = await booking(tx, '-20 minutes', { court: SEED.court2 });
      await actAs(tx, USERS.customer);
      expect(errorOf(await attempt(tx, `select public.mark_no_show($1)`, [missed]))).toBe(
        'forbidden',
      );
      await actAs(tx, USERS.staff);
      expect(errorOf(await attempt(tx, `select public.mark_no_show($1)`, [soon]))).toBe(
        'no_show_too_early',
      );
      expect(await scalar(tx, `select public.mark_no_show($1)`, [missed])).toBe('no_show');
      expect(errorOf(await attempt(tx, `select public.mark_no_show($1)`, [missed]))).toBe(
        'no_show_not_allowed',
      );
    });
  });

  it('restricts online booking after 3 no-shows in 30 days, then lifts it', async () => {
    await as(db, 'postgres', async (tx) => {
      const ids = [
        await booking(tx, '-2 days', { court: SEED.court1 }),
        await booking(tx, '-3 days', { court: SEED.court2 }),
        await booking(tx, '-1 hour', { court: SEED.court3 }),
      ];
      await actAs(tx, USERS.staff);
      const results = [];
      for (const id of ids) results.push(await scalar(tx, `select public.mark_no_show($1)`, [id]));
      expect(results).toEqual(['no_show', 'no_show', 'restricted']);

      await actAs(tx, USERS.customer);
      const hold = await attempt(
        tx,
        `select * from public.hold_booking($1, date_trunc('hour', now()) + interval '1 day', date_trunc('hour', now()) + interval '25 hours')`,
        [SEED.court1],
      );
      expect(errorOf(hold)).toBe('account_restricted');

      await actAs(tx, 'postgres');
      const until = await scalar<string>(
        tx,
        `select round(extract(epoch from restricted_until - now()) / 86400)::int from public.profiles where id = $1`,
        [USERS.customer],
      );
      expect(until).toBe(7);
      await tx.query(
        `update public.profiles set restricted_until = now() - interval '1 second' where id = $1`,
        [USERS.customer],
      );
      expect(await scalar(tx, 'select public.lift_expired_restrictions()')).toBe(1);
      expect(
        await scalar(tx, `select status from public.profiles where id = $1`, [USERS.customer]),
      ).toBe('active');
    });
  });

  it('lets only admins lift a restriction early', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(
        `update public.profiles set status = 'restricted', restricted_until = now() + interval '7 days' where id = $1`,
        [USERS.customer],
      );
      await actAs(tx, USERS.staff);
      expect(
        errorOf(await attempt(tx, `select public.lift_restriction($1)`, [USERS.customer])),
      ).toBe('forbidden');
      await actAs(tx, USERS.admin);
      await tx.query(`select public.lift_restriction($1)`, [USERS.customer]);
      await actAs(tx, 'postgres');
      expect(
        await scalar(tx, `select status from public.profiles where id = $1`, [USERS.customer]),
      ).toBe('active');
    });
  });
});

describe('completion', () => {
  it('completes checked-in bookings once they end', async () => {
    await as(db, 'postgres', async (tx) => {
      const finished = await booking(tx, '-2 hours', { status: 'checked_in' });
      const playing = await booking(tx, '-30 minutes', {
        court: SEED.court2,
        status: 'checked_in',
      });
      expect(await scalar(tx, 'select public.complete_finished_bookings()')).toBe(1);
      expect(await scalar(tx, `select status from public.bookings where id = $1`, [finished])).toBe(
        'completed',
      );
      expect(await scalar(tx, `select status from public.bookings where id = $1`, [playing])).toBe(
        'checked_in',
      );
    });
  });
});

describe('notification outbox', () => {
  const templates = (tx: Transaction) =>
    tx
      .query<{
        template: string;
      }>(`select template from public.notifications order by created_at, template`)
      .then((r) => r.rows.map((n) => n.template));

  it('queues confirmation, cancellation and no-show messages in the customer’s language', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(`update public.profiles set locale = 'en' where id = $1`, [USERS.customer]);
      const held = await booking(tx, '6 hours', { status: 'held' });
      await tx.query(`select public.wallet_post($1, 30000, 'referral')`, [USERS.customer]);
      await actAs(tx, USERS.customer);
      await tx.query(`select public.pay_booking_with_wallet($1)`, [held]);
      await tx.query(`select public.cancel_booking($1)`, [held]);
      await actAs(tx, 'postgres');
      const { rows } = await tx.query<{
        template: string;
        locale: string;
        phone: string;
        payload: Record<string, unknown>;
      }>(`select template, locale, phone, payload from public.notifications order by created_at`);
      expect(rows.map((r) => r.template).sort()).toEqual([
        'booking_cancelled',
        'booking_confirmed',
      ]);
      expect(rows[0]).toMatchObject({ locale: 'en', phone: '+919000000003' });
      expect(rows[0]!.payload).toMatchObject({
        customer_name: 'Customer One',
        court_hi: 'कोर्ट 1',
        time_zone: 'Asia/Kolkata',
        amount_paise: 30000,
      });
      expect(rows[0]!.payload.code).toMatch(/^\d{6}$/);
    });
  });

  it('queues walk-in confirmations only when a phone number was given', async () => {
    await as(db, 'postgres', async (tx) => {
      await booking(tx, '1 hour', { user: null });
      expect(await templates(tx)).toEqual(['booking_confirmed']);
    });
  });

  it('queues one reminder per booking, skipping bookings made inside the window', async () => {
    await as(db, 'postgres', async (tx) => {
      await booking(tx, '90 minutes', { createdAgo: '1 day' });
      await booking(tx, '90 minutes', { court: SEED.court2, createdAgo: '10 minutes' });
      await booking(tx, '5 hours', { court: SEED.court3, createdAgo: '1 day' });
      await tx.query('delete from public.notifications');
      expect(await scalar(tx, 'select public.queue_booking_reminders()')).toBe(1);
      await tx.query('select public.queue_booking_reminders()');
      expect(await templates(tx)).toEqual(['booking_reminder']);
    });
  });

  it('lets the dispatcher claim, retry and finish messages', async () => {
    await as(db, 'postgres', async (tx) => {
      await booking(tx, '1 hour');
      await booking(tx, '1 hour', { court: SEED.court2, user: USERS.customer2 });
      const claimed = await tx.query<{ id: string; status: string; attempts: number }>(
        `select * from public.claim_notifications(10)`,
      );
      expect(claimed.rows).toHaveLength(2);
      expect(claimed.rows.every((r) => r.status === 'sending' && r.attempts === 1)).toBe(true);
      expect((await tx.query(`select * from public.claim_notifications(10)`)).rows).toHaveLength(0);

      const [ok, failed] = claimed.rows.map((r) => r.id) as [string, string];
      await tx.query(`select public.finish_notification($1, true)`, [ok]);
      await tx.query(`select public.finish_notification($1, false, 'timeout')`, [failed]);
      const statuses = await tx.query<{ id: string; status: string; last_error: string | null }>(
        `select id, status, last_error from public.notifications`,
      );
      expect(statuses.rows.find((r) => r.id === ok)?.status).toBe('sent');
      expect(statuses.rows.find((r) => r.id === failed)).toMatchObject({
        status: 'queued',
        last_error: 'timeout',
      });
    });
  });

  it('shows customers only their own notifications and hides the dispatcher API', async () => {
    await as(db, 'postgres', async (tx) => {
      await booking(tx, '1 hour');
      await booking(tx, '1 hour', { court: SEED.court2, user: USERS.customer2 });
      await actAs(tx, USERS.customer2);
      expect(await scalar(tx, 'select count(*)::int from public.notifications')).toBe(1);
      expect(errorOf(await attempt(tx, 'select * from public.claim_notifications(10)'))).toMatch(
        /permission denied/,
      );
      expect(errorOf(await attempt(tx, `select private.signing_key('checkin_qr')`))).toMatch(
        /permission denied/,
      );
    });
  });
});
