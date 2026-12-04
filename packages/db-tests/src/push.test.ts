import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { actAs, as, attempt, createTestDb, scalar, USERS } from './db';

let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
});

const errorOf = (result: Awaited<ReturnType<typeof attempt>>) => (result.ok ? 'ok' : result.error);
const TOKEN = 'ExponentPushToken[abcdefghij0123456789]';

describe('push tokens', () => {
  it('registers a device for the signed-in user and moves it on re-login', async () => {
    await as(db, USERS.customer, async (tx) => {
      await tx.query(`select public.register_push_token($1, 'android')`, [TOKEN]);
      expect(await scalar(tx, `select count(*)::int from public.push_tokens`)).toBe(1);
      expect(
        errorOf(await attempt(tx, `select public.register_push_token('not-a-token', 'android')`)),
      ).toBe('invalid_input');

      await actAs(tx, USERS.customer2);
      expect(await scalar(tx, `select count(*)::int from public.push_tokens`)).toBe(0);
      await tx.query(`select public.register_push_token($1, 'android')`, [TOKEN]);
      await actAs(tx, 'postgres');
      expect(
        await scalar(tx, `select user_id from public.push_tokens where token = $1`, [TOKEN]),
      ).toBe(USERS.customer2);
    });
  });

  it('cannot be written directly or read by others', async () => {
    await as(db, USERS.customer, async (tx) => {
      expect(
        errorOf(
          await attempt(
            tx,
            `insert into public.push_tokens (token, user_id, platform) values ($1, $2, 'ios')`,
            [TOKEN, USERS.customer2],
          ),
        ),
      ).toMatch(/permission denied/);
    });
  });
});
