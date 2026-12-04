import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { as, createTestDb, scalar, SEED, USERS } from './db';

let db: PGlite;

beforeAll(async () => {
  db = await createTestDb();
});

const price = (resourceId: string, start: string, end: string) =>
  db.query<{ price_paise: number; daypart: string }>(
    `select price_paise, daypart from public.resolve_price($1, $2::timestamptz, $3::timestamptz)`,
    [resourceId, start, end],
  );

// 2026-11-02 is a Monday; 2026-11-01 is a Sunday.
const ist = (date: string, time: string) => `${date}T${time}:00+05:30`;

describe('seed catalogue', () => {
  it('has badminton with 4 active courts open 06:00-22:00 every day', async () => {
    expect(
      await scalar<number>(
        db,
        `select count(*)::int from public.resources where sport_id = $1 and is_active`,
        [SEED.badminton],
      ),
    ).toBe(4);
    const { rows } = await db.query<{ open_time: string; close_time: string }>(
      `select distinct open_time::text, close_time::text from public.operating_hours where sport_id = $1`,
      [SEED.badminton],
    );
    expect(rows).toEqual([{ open_time: '06:00:00', close_time: '22:00:00' }]);
  });

  it('ships booking settings as data, not code', async () => {
    expect(
      await scalar(db, `select value from public.app_settings where key = 'booking.hold_minutes'`),
    ).toBe(5);
    expect(
      await scalar(
        db,
        `select value from public.app_settings where key = 'pricing.price_includes_tax'`,
      ),
    ).toBe(false);
  });
});

describe('resolve_price', () => {
  it('charges the flat ₹300 launch price for off-peak and peak', async () => {
    const offpeak = await price(
      SEED.court1,
      ist('2026-11-02', '10:00'),
      ist('2026-11-02', '11:00'),
    );
    const peak = await price(SEED.court1, ist('2026-11-02', '17:00'), ist('2026-11-02', '18:00'));
    expect(offpeak.rows).toEqual([{ price_paise: 30000, daypart: 'offpeak' }]);
    expect(peak.rows).toEqual([{ price_paise: 30000, daypart: 'peak' }]);
  });

  it('returns nothing outside every rule window', async () => {
    expect(
      (await price(SEED.court1, ist('2026-11-02', '22:00'), ist('2026-11-02', '23:00'))).rows,
    ).toEqual([]);
    expect(
      (await price(SEED.court1, ist('2026-11-02', '05:00'), ist('2026-11-02', '06:00'))).rows,
    ).toEqual([]);
  });

  it('prefers resource rules, then day-of-week rules, then the narrowest window', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(
        `insert into public.pricing_rules (sport_id, resource_id, start_time, end_time, daypart, price_paise)
         values ($1, $2, '06:00', '12:00', 'offpeak', 25000)`,
        [SEED.badminton, SEED.court1],
      );
      await tx.query(
        `insert into public.pricing_rules (sport_id, day_of_week, start_time, end_time, daypart, price_paise)
         values ($1, 0, '06:00', '22:00', 'peak', 35000)`,
        [SEED.badminton],
      );
      const q = (resource: string, date: string, from: string, to: string) =>
        tx.query<{ price_paise: number }>(
          `select price_paise from public.resolve_price($1, $2::timestamptz, $3::timestamptz)`,
          [resource, ist(date, from), ist(date, to)],
        );
      expect((await q(SEED.court1, '2026-11-02', '10:00', '11:00')).rows[0]?.price_paise).toBe(
        25000,
      );
      expect((await q(SEED.court2, '2026-11-02', '10:00', '11:00')).rows[0]?.price_paise).toBe(
        30000,
      );
      expect((await q(SEED.court2, '2026-11-01', '10:00', '11:00')).rows[0]?.price_paise).toBe(
        35000,
      );
      // A resource rule outranks a day-of-week sport rule.
      expect((await q(SEED.court1, '2026-11-01', '10:00', '11:00')).rows[0]?.price_paise).toBe(
        25000,
      );
    });
  });

  it('honours validity dates and the active flag', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query(
        `insert into public.pricing_rules (sport_id, start_time, end_time, daypart, price_paise, valid_from, valid_to)
         values ($1, '10:00', '11:00', 'offpeak', 20000, '2026-12-01', '2026-12-31')`,
        [SEED.badminton],
      );
      await tx.query(
        `insert into public.pricing_rules (sport_id, start_time, end_time, daypart, price_paise, is_active)
         values ($1, '10:00', '11:00', 'offpeak', 10000, false)`,
        [SEED.badminton],
      );
      const at = (date: string) =>
        scalar<number>(
          tx,
          `select price_paise from public.resolve_price($1, $2::timestamptz, $3::timestamptz)`,
          [SEED.court1, ist(date, '10:00'), ist(date, '11:00')],
        );
      expect(await at('2026-11-30')).toBe(30000);
      expect(await at('2026-12-15')).toBe(20000);
      expect(await at('2027-01-01')).toBe(30000);
    });
  });

  it('rejects a court-specific rule whose court belongs to another sport', async () => {
    await expect(
      as(db, 'postgres', async (tx) => {
        await tx.query(
          `insert into public.pricing_rules (sport_id, resource_id, start_time, end_time, daypart, price_paise)
           values ($1, $2, '06:00', '22:00', 'offpeak', 1)`,
          [SEED.tableTennis, SEED.court1],
        );
      }),
    ).rejects.toThrow(/does not belong/);
  });
});

describe('catalogue RLS', () => {
  const BADMINTON_COURTS = 'select count(*)::int from public.resources where sport_id = $1';

  it('lets anyone read the active catalogue and settings', async () => {
    await as(db, 'anon', async (tx) => {
      expect(await scalar(tx, BADMINTON_COURTS, [SEED.badminton])).toBe(4);
      expect(
        await scalar(tx, 'select count(*)::int from public.pricing_rules where sport_id = $1', [
          SEED.badminton,
        ]),
      ).toBe(2);
      expect(await scalar(tx, 'select count(*)::int from public.app_settings')).toBeGreaterThan(5);
    });
  });

  it('hides inactive courts from customers but not from admins', async () => {
    await as(db, 'postgres', async (tx) => {
      await tx.query('update public.resources set is_active = false where id = $1', [SEED.court2]);
      await tx.exec('set local role authenticated');
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ sub: USERS.customer }),
      ]);
      expect(await scalar(tx, BADMINTON_COURTS, [SEED.badminton])).toBe(3);
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ sub: USERS.admin }),
      ]);
      expect(await scalar(tx, BADMINTON_COURTS, [SEED.badminton])).toBe(4);
    });
  });

  it('stops anonymous users and customers from editing the catalogue', async () => {
    await expect(
      as(db, 'anon', (tx) =>
        tx.query(`update public.pricing_rules set price_paise = 1 where sport_id = $1`, [
          SEED.badminton,
        ]),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(db, USERS.customer, (tx) =>
        tx.query(
          `insert into public.sports (venue_id, slug, name_en, name_hi) values ($1, 'hack', 'Hack', 'हैक')`,
          [SEED.venue],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
    const changed = await as(db, USERS.customer, async (tx) => {
      const result = await tx.query(`update public.pricing_rules set price_paise = 1`);
      return result.affectedRows;
    });
    expect(changed).toBe(0);
  });

  it('lets staff read blocks but only admins write them', async () => {
    const block = `insert into public.resource_blocks (resource_id, time_range, reason)
                   values ($1, tstzrange($2::timestamptz, $3::timestamptz), 'Net repair')`;
    const args = [SEED.court1, ist('2026-11-02', '10:00'), ist('2026-11-02', '12:00')];
    await expect(as(db, USERS.staff, (tx) => tx.query(block, args))).rejects.toThrow(
      /row-level security/,
    );
    await as(db, USERS.admin, async (tx) => {
      await tx.query(block, args);
      expect(await scalar(tx, 'select count(*)::int from public.resource_blocks')).toBe(1);
    });
    expect(
      await as(db, USERS.customer, (tx) =>
        scalar(tx, 'select count(*)::int from public.resource_blocks'),
      ),
    ).toBe(0);
  });

  it('records admin changes in the audit log, readable only by admins', async () => {
    await as(db, USERS.admin, async (tx) => {
      await tx.query(`update public.resources set name_hi = 'कोर्ट एक' where id = $1`, [
        SEED.court1,
      ]);
      const { rows } = await tx.query<{ actor_id: string; action: string; diff: unknown }>(
        `select actor_id, action, diff from public.audit_log where entity = 'resources' and entity_id = $1`,
        [SEED.court1],
      );
      const update = rows.find((r) => r.action === 'update');
      expect(update?.actor_id).toBe(USERS.admin);
      expect(update?.diff).toMatchObject({ new: { name_hi: 'कोर्ट एक' } });
    });
    expect(
      await as(db, USERS.customer, (tx) =>
        scalar(tx, 'select count(*)::int from public.audit_log'),
      ),
    ).toBe(0);
  });
});

describe('resource blocks', () => {
  it('rejects overlapping blocks on the same court', async () => {
    await expect(
      as(db, 'postgres', async (tx) => {
        const insert = `insert into public.resource_blocks (resource_id, time_range)
                        values ($1, tstzrange($2::timestamptz, $3::timestamptz))`;
        await tx.query(insert, [
          SEED.court1,
          ist('2026-11-02', '10:00'),
          ist('2026-11-02', '12:00'),
        ]);
        await tx.query(insert, [
          SEED.court1,
          ist('2026-11-02', '11:00'),
          ist('2026-11-02', '13:00'),
        ]);
      }),
    ).rejects.toThrow(/resource_blocks_no_overlap/);
  });

  it('allows back-to-back blocks and the same time on another court', async () => {
    await as(db, 'postgres', async (tx) => {
      const insert = `insert into public.resource_blocks (resource_id, time_range)
                      values ($1, tstzrange($2::timestamptz, $3::timestamptz))`;
      await tx.query(insert, [SEED.court1, ist('2026-11-02', '10:00'), ist('2026-11-02', '12:00')]);
      await tx.query(insert, [SEED.court1, ist('2026-11-02', '12:00'), ist('2026-11-02', '13:00')]);
      await tx.query(insert, [SEED.court2, ist('2026-11-02', '10:00'), ist('2026-11-02', '12:00')]);
    });
  });
});

describe('app settings', () => {
  const update = (value: string) =>
    as(db, USERS.admin, async (tx) => {
      await tx.query(
        `update public.app_settings set value = $1::jsonb where key = 'booking.hold_minutes'`,
        [value],
      );
      return scalar(tx, `select value from public.app_settings where key = 'booking.hold_minutes'`);
    });

  it('lets admins change a value', async () => {
    expect(await update('10')).toBe(10);
  });

  it('rejects type changes, negatives and fractions', async () => {
    await expect(update('"ten"')).rejects.toThrow(/must stay of type/);
    await expect(update('-1')).rejects.toThrow(/non-negative integer/);
    await expect(update('2.5')).rejects.toThrow(/non-negative integer/);
  });

  it('ignores updates from customers', async () => {
    const value = await as(db, USERS.customer, async (tx) => {
      await tx.query(
        `update public.app_settings set value = '99' where key = 'booking.hold_minutes'`,
      );
      return scalar(tx, `select value from public.app_settings where key = 'booking.hold_minutes'`);
    });
    expect(value).toBe(5);
  });
});
