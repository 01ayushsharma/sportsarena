import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './db';

let db: PGlite;

beforeAll(async () => {
  db = await createTestDb({ seed: false });
});

const rows = async <T>(sql: string) => (await db.query<T>(sql)).rows;

// Functions the public (signed-out) site is allowed to call. Everything else needs a session.
const ANON_FUNCTIONS = new Set([
  'get_availability',
  'get_session_availability',
  'resolve_price',
  'setting_int',
  'is_member',
]);

describe('schema security audit (README §13)', () => {
  it('enables row level security on every public table', async () => {
    const tables = await rows<{ relname: string }>(`
      select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
      order by 1`);
    expect(tables.map((t) => t.relname)).toEqual([]);
  });

  it('pins search_path on every SECURITY DEFINER function', async () => {
    const unsafe = await rows<{ name: string }>(`
      select n.nspname || '.' || p.proname as name
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private') and p.prosecdef
        and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
      order by 1`);
    expect(unsafe.map((f) => f.name)).toEqual([]);
  });

  it('lets signed-out visitors call only the public read functions', async () => {
    const callable = await rows<{ proname: string }>(`
      select distinct p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
      order by 1`);
    const unexpected = callable.map((f) => f.proname).filter((name) => !ANON_FUNCTIONS.has(name));
    expect(unexpected).toEqual([]);
    expect(callable.map((f) => f.proname)).toContain('get_availability');
  });

  it('never lets API roles write money tables directly', async () => {
    const writable = await rows<{ grantee: string; table_name: string; privilege_type: string }>(`
      select grantee, table_name, privilege_type from information_schema.role_table_grants
      where table_schema = 'public'
        and table_name in ('payments', 'wallet_transactions', 'bookings', 'memberships',
                           'fee_invoices', 'coupon_redemptions', 'pickup_requests', 'audit_log')
        and grantee in ('anon', 'authenticated')
        and privilege_type in ('INSERT', 'UPDATE', 'DELETE')
      order by 1, 2, 3`);
    expect(writable).toEqual([]);
  });

  it('keeps the private schema (signing keys, helpers) away from signed-out visitors', async () => {
    const usage = await rows<{ usable: boolean }>(
      `select has_schema_privilege('anon', 'private', 'usage') as usable`,
    );
    expect(usage[0]!.usable).toBe(false);
  });
});
