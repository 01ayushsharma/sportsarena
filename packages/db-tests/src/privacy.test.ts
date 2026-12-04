import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { actAs, as, attempt, createTestDb, scalar, SEED, USERS } from './db';

let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
});

const errorOf = (result: Awaited<ReturnType<typeof attempt>>) => (result.ok ? 'ok' : result.error);

describe('request_account_deletion', () => {
  it('refuses while a booking is upcoming, then anonymises the profile', async () => {
    await as(db, 'postgres', async (tx) => {
      const booking = await scalar<string>(
        tx,
        `insert into public.bookings (user_id, resource_id, time_range, status, price_paise)
         values ($1, $2, tstzrange(now() + interval '1 day', now() + interval '1 day 1 hour'),
                 'confirmed', 30000) returning id`,
        [USERS.customer, SEED.court1],
      );
      await actAs(tx, USERS.customer);
      expect(errorOf(await attempt(tx, `select public.request_account_deletion()`))).toBe(
        'account_has_active_items',
      );

      await actAs(tx, 'postgres');
      await tx.query(`update public.bookings set status = 'cancelled' where id = $1`, [booking]);
      await actAs(tx, USERS.customer);
      expect(errorOf(await attempt(tx, `select public.request_account_deletion()`))).toBe('ok');

      await actAs(tx, 'postgres');
      const profile = (
        await tx.query<Record<string, unknown>>(
          `select full_name, phone, email, status from public.profiles where id = $1`,
          [USERS.customer],
        )
      ).rows[0];
      expect(profile).toEqual({ full_name: null, phone: null, email: null, status: 'deleted' });
      // Financial history stays (unlinked from any personal details).
      expect(
        await scalar(tx, `select count(*)::int from public.bookings where id = $1`, [booking]),
      ).toBe(1);
    });
  });

  it('needs a signed-in user', async () => {
    await as(db, 'anon', async (tx) => {
      expect(errorOf(await attempt(tx, `select public.request_account_deletion()`))).toMatch(
        /forbidden|permission denied/,
      );
    });
  });
});

describe('venue contact details', () => {
  it('are public to read, admin-only to change, and validated', async () => {
    await as(db, USERS.admin, async (tx) => {
      expect(
        errorOf(await attempt(tx, `update public.venues set maps_url = 'javascript:alert(1)'`)),
      ).toMatch(/check constraint/);
      await tx.query(`update public.venues set phone = '+919876543210'`);
      await actAs(tx, 'anon');
      expect(await scalar(tx, `select phone from public.venues`)).toBe('+919876543210');
      await actAs(tx, USERS.staff);
      await tx.query(`update public.venues set phone = '+919000000000'`);
      await actAs(tx, 'postgres');
      expect(await scalar(tx, `select phone from public.venues`)).toBe('+919876543210');
    });
  });
});
