import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const here = path.dirname(fileURLToPath(import.meta.url));
const supabaseDir = path.resolve(here, '../../../supabase');

export const USERS = {
  admin: 'a0000000-0000-4000-8000-000000000001',
  staff: 'a0000000-0000-4000-8000-000000000002',
  customer: 'a0000000-0000-4000-8000-000000000003',
  customer2: 'a0000000-0000-4000-8000-000000000004',
  coach: 'a0000000-0000-4000-8000-000000000005',
} as const;

export const SEED = {
  venue: '00000000-0000-4000-8000-0000000000a1',
  badminton: 'b0000000-0000-4000-8000-000000000001',
  court1: 'c0000000-0000-4000-8000-000000000001',
  court2: 'c0000000-0000-4000-8000-000000000002',
  court3: 'c0000000-0000-4000-8000-000000000003',
  court4: 'c0000000-0000-4000-8000-000000000004',
  tableTennis: 'b0000000-0000-4000-8000-000000000002',
  turf: 'b0000000-0000-4000-8000-000000000005',
  swimming: 'b0000000-0000-4000-8000-000000000006',
  ttTable1: 'd0000000-0000-4000-8000-000000000001',
  turfA: 'd0000000-0000-4000-8000-000000000005',
  pool: 'd0000000-0000-4000-8000-000000000006',
} as const;

/** Fresh in-memory Postgres with the Supabase stub, every migration and (optionally) seed.sql. */
export async function createTestDb({ seed = true } = {}): Promise<PGlite> {
  const db = await PGlite.create({ extensions: { btree_gist, pgcrypto } });
  await db.exec(readFileSync(path.join(here, 'supabase-stub.sql'), 'utf8'));

  const migrationsDir = path.join(supabaseDir, 'migrations');
  for (const file of readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    await db.exec(readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
  if (seed) await db.exec(readFileSync(path.join(supabaseDir, 'seed.sql'), 'utf8'));
  return db;
}

export type Actor = 'anon' | 'postgres' | (typeof USERS)[keyof typeof USERS] | (string & {});

const ROLLBACK = Symbol('rollback');

/** Runs `fn` as the given actor inside a transaction that is always rolled back. */
export async function as<T>(
  db: PGlite,
  actor: Actor,
  fn: (tx: Transaction) => Promise<T>,
): Promise<T> {
  let result: T | undefined;
  try {
    await db.transaction(async (tx) => {
      await actAs(tx, actor);
      result = await fn(tx);
      throw ROLLBACK;
    });
  } catch (error) {
    if (error !== ROLLBACK) throw error;
  }
  return result as T;
}

/** Switches role/JWT claims inside an open transaction (for multi-actor scenarios). */
export async function actAs(tx: Transaction, actor: Actor): Promise<void> {
  await tx.exec('reset role');
  await tx.query(`select set_config('request.jwt.claims', '', true)`);
  if (actor === 'anon') {
    await tx.exec('set local role anon');
  } else if (actor !== 'postgres') {
    await tx.exec('set local role authenticated');
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: actor, role: 'authenticated' }),
    ]);
  }
}

/** Savepoint-wrapped call that returns the error message instead of aborting the transaction. */
export async function attempt(
  tx: Transaction,
  sql: string,
  params: unknown[] = [],
): Promise<{ ok: true; rows: Record<string, unknown>[] } | { ok: false; error: string }> {
  await tx.exec('savepoint attempt');
  try {
    const { rows } = await tx.query<Record<string, unknown>>(sql, params);
    await tx.exec('release savepoint attempt');
    return { ok: true, rows };
  } catch (error) {
    await tx.exec('rollback to savepoint attempt');
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Convenience: first column of the first row. */
export async function scalar<T>(tx: Transaction | PGlite, sql: string, params: unknown[] = []) {
  const { rows } = await tx.query<Record<string, T>>(sql, params);
  const first = rows[0];
  return first ? (Object.values(first)[0] as T) : undefined;
}
