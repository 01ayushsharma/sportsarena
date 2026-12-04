import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { SEED, USERS } from './db';

// Real multi-connection Postgres (README §8.5). CI sets DATABASE_URL after `supabase start`;
// PGlite is single-connection, so this suite is skipped locally.
const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 25 }) : null;

afterAll(async () => {
  await pool?.end();
});

async function asUser<T>(userId: string, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool!.connect();
  try {
    await client.query('begin');
    await client.query('set local role authenticated');
    await client.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: userId, role: 'authenticated' }),
    ]);
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

describe.skipIf(!pool)('concurrent bookings on real Postgres', () => {
  it('lets exactly one of 20 simultaneous inserts take the same court and time', async () => {
    const start = `now() + interval '40 days'`;
    const attempts = Array.from({ length: 20 }, async () => {
      const client = await pool!.connect();
      try {
        await client.query(
          `insert into public.bookings (user_id, resource_id, time_range, status, price_paise)
           values ($1, $2, tstzrange(date_trunc('hour', ${start}), date_trunc('hour', ${start}) + interval '1 hour'),
                   'confirmed', 30000)`,
          [USERS.customer, SEED.court3],
        );
        return true;
      } catch (error) {
        expect((error as { code?: string }).code).toBe('23P01');
        return false;
      } finally {
        client.release();
      }
    });
    const results = await Promise.all(attempts);
    expect(results.filter(Boolean)).toHaveLength(1);
    await pool!.query(
      `delete from public.bookings where resource_id = $1 and lower(time_range) > now() + interval '39 days'`,
      [SEED.court3],
    );
  });

  it('gives a contested slot to exactly one of two customers holding at once', async () => {
    const { rows } = await pool!.query<{ starts: string; ends: string }>(
      `select ((now() at time zone 'Asia/Kolkata')::date + 1 + time '21:00') at time zone 'Asia/Kolkata' as starts,
              ((now() at time zone 'Asia/Kolkata')::date + 1 + time '22:00') at time zone 'Asia/Kolkata' as ends`,
    );
    const { starts, ends } = rows[0]!;
    const hold = (user: string) =>
      asUser(user, (client) =>
        client.query(`select * from public.hold_booking($1, $2, $3)`, [SEED.court3, starts, ends]),
      ).then(
        () => 'ok',
        (error: { message?: string }) => error.message ?? 'error',
      );
    const outcomes = await Promise.all([hold(USERS.customer), hold(USERS.customer2)]);
    expect(outcomes.sort()).toEqual(['ok', 'slot_unavailable']);
    await pool!.query(
      `delete from public.bookings where resource_id = $1 and time_range && tstzrange($2, $3)`,
      [SEED.court3, starts, ends],
    );
  });
});
