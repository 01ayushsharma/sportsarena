import { describe, expect, it } from 'vitest';
import {
  combineSlots,
  counterSeatsSchema,
  couponDiscountPaise,
  couponInputSchema,
  holdRequestSchema,
  isFreeCancellation,
  walkInSchema,
  closeCashSessionSchema,
  type AvailabilitySlot,
} from './booking';

describe('counterSeatsSchema', () => {
  const base = {
    sessionId: 'e0000000-0000-4000-8000-000000000001',
    seats: '3',
    customerName: 'Walk-in family',
    customerPhone: '',
    method: 'cash',
    amount: '',
    idempotencyKey: 'f0000000-0000-4000-8000-000000000001',
  };

  it('requires the in-person safety declaration', () => {
    const result = counterSeatsSchema.safeParse(base);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('declaration_required');
  });

  it('parses seats and treats an empty amount as full price', () => {
    expect(counterSeatsSchema.parse({ ...base, declared: 'on' })).toMatchObject({
      seats: 3,
      customerPhone: null,
      amount: null,
    });
  });
});

describe('couponInputSchema', () => {
  const base = {
    code: 'first10',
    type: 'percent',
    value: '10',
    maxDiscount: '50',
    minAmount: '',
    validFrom: '',
    validTo: '',
    limitTotal: '',
    limitPerUser: '1',
    audience: 'new',
  };

  it('normalises a percent coupon (max discount in paise, unticked = false)', () => {
    expect(couponInputSchema.parse(base)).toEqual({
      code: 'FIRST10',
      type: 'percent',
      value: 10,
      maxDiscountPaise: 5000,
      minAmountPaise: 0,
      validFrom: null,
      validTo: null,
      usageLimitTotal: null,
      usageLimitPerUser: 1,
      audience: 'new',
      stackable: false,
      isActive: false,
    });
  });

  it('stores flat values in paise and drops the max discount', () => {
    const flat = couponInputSchema.parse({ ...base, type: 'flat', value: '50', isActive: 'on' });
    expect(flat).toMatchObject({ value: 5000, maxDiscountPaise: null, isActive: true });
  });

  it('rejects bad codes, percent over 100 and reversed dates', () => {
    expect(couponInputSchema.safeParse({ ...base, code: 'a b' }).success).toBe(false);
    expect(couponInputSchema.safeParse({ ...base, value: '150' }).success).toBe(false);
    expect(
      couponInputSchema.safeParse({ ...base, validFrom: '2026-11-02', validTo: '2026-11-01' })
        .success,
    ).toBe(false);
  });
});

const COURT = 'c0000000-0000-4000-8000-000000000001';
const OTHER = 'c0000000-0000-4000-8000-000000000002';

const slot = (resource: string, hour: number, overrides: Partial<AvailabilitySlot> = {}) => ({
  resource_id: resource,
  starts_at: `2026-11-02T${String(hour).padStart(2, '0')}:00:00+05:30`,
  ends_at: `2026-11-02T${String(hour + 1).padStart(2, '0')}:00:00+05:30`,
  status: 'free' as const,
  price_paise: 30000,
  daypart: 'offpeak',
  bookable: true,
  ...overrides,
});

const grid = [
  slot(COURT, 10),
  slot(COURT, 11),
  slot(COURT, 12, { bookable: false, status: 'booked' }),
  slot(COURT, 13),
  slot(OTHER, 10),
];

describe('combineSlots', () => {
  it('combines adjacent slots on one court and sums prices', () => {
    expect(combineSlots(grid, COURT, [grid[1]!.starts_at, grid[0]!.starts_at])).toEqual({
      resourceId: COURT,
      startsAt: grid[0]!.starts_at,
      endsAt: grid[1]!.ends_at,
      pricePaise: 60000,
      count: 2,
    });
  });

  it('matches instants regardless of offset formatting', () => {
    expect(combineSlots(grid, COURT, ['2026-11-02T04:30:00.000Z'])?.count).toBe(1);
  });

  it('rejects gaps, unavailable slots, other courts and empty selections', () => {
    expect(combineSlots(grid, COURT, [grid[0]!.starts_at, grid[3]!.starts_at])).toBeNull();
    expect(combineSlots(grid, COURT, [grid[2]!.starts_at])).toBeNull();
    expect(combineSlots(grid, OTHER, [grid[4]!.starts_at, grid[1]!.starts_at])).toBeNull();
    expect(combineSlots(grid, COURT, ['2026-11-02T15:00:00+05:30'])).toBeNull();
    expect(combineSlots(grid, COURT, [])).toBeNull();
  });
});

describe('couponDiscountPaise', () => {
  const first10 = { type: 'percent' as const, value: 10, max_discount_paise: 10000 };
  it('applies a capped percentage rounded down to the paisa', () => {
    expect(couponDiscountPaise(first10, 30000)).toBe(3000);
    expect(couponDiscountPaise(first10, 200000)).toBe(10000);
    expect(couponDiscountPaise(first10, 12345)).toBe(1234);
  });
  it('never discounts a flat coupon below zero', () => {
    expect(couponDiscountPaise({ type: 'flat', value: 5000, max_discount_paise: null }, 3000)).toBe(
      3000,
    );
  });
});

describe('isFreeCancellation', () => {
  const now = new Date('2026-11-02T00:00:00Z');
  it('is free at exactly the threshold and not after it', () => {
    expect(isFreeCancellation(new Date('2026-11-02T04:00:00Z'), now, 4)).toBe(true);
    expect(isFreeCancellation(new Date('2026-11-02T03:59:59Z'), now, 4)).toBe(false);
  });
});

describe('schemas', () => {
  it('requires offsets on hold instants', () => {
    expect(
      holdRequestSchema.safeParse({
        resourceId: COURT,
        startsAt: '2026-11-02T10:00:00',
        endsAt: '2026-11-02T11:00:00',
      }).success,
    ).toBe(false);
    expect(
      holdRequestSchema.safeParse({
        resourceId: COURT,
        startsAt: '2026-11-02T10:00:00+05:30',
        endsAt: '2026-11-02T11:00:00+05:30',
      }).success,
    ).toBe(true);
  });

  it('parses a walk-in with optional phone and amount', () => {
    const parsed = walkInSchema.parse({
      resourceId: COURT,
      startsAt: '2026-11-02T10:00:00+05:30',
      hours: '2',
      customerName: ' Ravi ',
      customerPhone: '98123 45678',
      method: 'cash',
      amount: '',
      idempotencyKey: '7f8c1d3e-2a4b-4c5d-8e6f-0a1b2c3d4e5f',
    });
    expect(parsed).toMatchObject({
      hours: 2,
      customerName: 'Ravi',
      customerPhone: '+919812345678',
      amount: null,
    });
    expect(walkInSchema.shape.customerPhone.parse('')).toBeNull();
    expect(walkInSchema.shape.amount.parse('250.5')).toBe(25050);
  });

  it('converts counted cash to paise and rejects negatives', () => {
    expect(closeCashSessionSchema.parse({ countedCash: '1050', note: '' })).toEqual({
      countedCash: 105000,
      note: null,
    });
    expect(closeCashSessionSchema.safeParse({ countedCash: '-1', note: '' }).success).toBe(false);
  });
});
