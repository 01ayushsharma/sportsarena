import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { as, createTestDb, scalar, USERS } from './db';

let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
});

describe('foundation', () => {
  it('enables RLS on every public table', async () => {
    const { rows } = await db.query<{ tablename: string }>(
      `select tablename from pg_tables where schemaname = 'public' and not rowsecurity`,
    );
    expect(rows).toEqual([]);
  });

  it('creates a profile and customer role on signup', async () => {
    await as(db, 'postgres', async (tx) => {
      const id = '10000000-0000-4000-8000-000000000001';
      await tx.query(`insert into auth.users (id, phone) values ($1, '919100000001')`, [id]);
      expect(await scalar(tx, `select phone from public.profiles where id = $1`, [id])).toBe(
        '+919100000001',
      );
      expect(await scalar(tx, `select role from public.user_roles where user_id = $1`, [id])).toBe(
        'customer',
      );
    });
  });

  it('lets a customer see only their own profile', async () => {
    const visible = await as(db, USERS.customer, (tx) =>
      scalar<number>(tx, 'select count(*)::int from public.profiles'),
    );
    expect(visible).toBe(1);
  });

  it('blocks customers from changing their status or granting roles', async () => {
    await expect(
      as(db, USERS.customer, (tx) =>
        tx.query(`update public.profiles set status = 'active' where id = $1`, [USERS.customer]),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(db, USERS.customer, (tx) =>
        tx.query(`insert into public.user_roles (user_id, role) values ($1, 'admin')`, [
          USERS.customer,
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('denies anonymous access to profiles', async () => {
    await expect(as(db, 'anon', (tx) => tx.query('select 1 from public.profiles'))).rejects.toThrow(
      /permission denied/,
    );
  });
});
