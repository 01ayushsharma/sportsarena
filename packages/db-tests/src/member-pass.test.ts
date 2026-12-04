import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { actAs, as, attempt, createTestDb, scalar, USERS } from './db';

let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
});

const errorOf = (result: Awaited<ReturnType<typeof attempt>>) => (result.ok ? 'ok' : result.error);

describe('member pass', () => {
  it('is issued only to active members and verified by staff', async () => {
    await as(db, 'postgres', async (tx) => {
      await actAs(tx, USERS.customer);
      expect(errorOf(await attempt(tx, `select public.issue_member_pass()`))).toBe('forbidden');

      await actAs(tx, 'postgres');
      await tx.query(
        `insert into public.memberships (user_id, plan_id, status, price_paise, start_date, end_date)
         select $1, id, 'active', price_paise, private.local_today(), private.local_today() + 29
         from public.membership_plans where code = 'monthly'`,
        [USERS.customer],
      );
      await actAs(tx, USERS.customer);
      const token = (await scalar<string>(tx, `select public.issue_member_pass()`))!;

      expect(
        errorOf(await attempt(tx, `select * from public.verify_member_pass($1)`, [token])),
      ).toBe('forbidden');
      await actAs(tx, USERS.staff);
      const result = await tx.query<{ valid: boolean; full_name: string; plan_en: string }>(
        `select valid, full_name, plan_en from public.verify_member_pass($1)`,
        [token],
      );
      expect(result.rows[0]).toEqual({
        valid: true,
        full_name: 'Customer One',
        plan_en: 'Monthly',
      });

      const forged = token.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
      expect(
        errorOf(await attempt(tx, `select * from public.verify_member_pass($1)`, [forged])),
      ).toBe('invalid_token');
    });
  });

  it('expires after the configured seconds', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(
        `update public.app_settings set value = '0' where key = 'membership.pass_seconds'`,
      );
      await tx.query(
        `insert into public.memberships (user_id, plan_id, status, price_paise, start_date, end_date)
         select $1, id, 'active', price_paise, private.local_today(), private.local_today() + 29
         from public.membership_plans where code = 'monthly'`,
        [USERS.customer],
      );
      await actAs(tx, USERS.customer);
      const token = (await scalar<string>(tx, `select public.issue_member_pass()`))!;
      await actAs(tx, USERS.staff);
      expect(
        errorOf(await attempt(tx, `select * from public.verify_member_pass($1)`, [token])),
      ).toBe('invalid_token');
    });
  });
});
