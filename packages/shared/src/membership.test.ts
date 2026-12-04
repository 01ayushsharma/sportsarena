import { describe, expect, it } from 'vitest';
import { en } from './i18n/en';
import {
  effectiveHourlyPaise,
  isSuperPlan,
  isMemberPassToken,
  memberPrice,
  parseBenefit,
  planBenefitLines,
  planInputSchema,
  recurringInputSchema,
  type PricedSlot,
} from './membership';

const offpeak = (pricePaise = 30000): PricedSlot => ({
  pricePaise,
  daypart: 'offpeak',
  minutes: 60,
});
const peak = (pricePaise = 30000): PricedSlot => ({ pricePaise, daypart: 'peak', minutes: 60 });

describe('parseBenefit', () => {
  it('accepts valid configs and rejects malformed ones (same rules as the DB)', () => {
    expect(parseBenefit('included_hours', { hours: 8, overage_price_paise: 27000 })).toEqual({
      type: 'included_hours',
      hours: 8,
      overagePricePaise: 27000,
    });
    expect(parseBenefit('percent_discount', { percent: 0 })).toBeNull();
    expect(parseBenefit('percent_discount', { percent: '20' })).toBeNull();
    expect(parseBenefit('unlimited_offpeak', { peak_percent: 12.5 })).toBeNull();
    expect(parseBenefit('included_hours', { hours: 8 })).toBeNull();
    expect(parseBenefit('other', {})).toBeNull();
  });
});

describe('memberPrice (mirrors private.price_booking)', () => {
  const included = { type: 'included_hours', hours: 8, overagePricePaise: 27000 } as const;

  it('included hours: free while covered, then the member rate, capped at the standard rate', () => {
    expect(memberPrice(included, [offpeak(), offpeak()], 120)).toEqual({
      pricePaise: 0,
      coveredMinutes: 120,
    });
    expect(memberPrice(included, [offpeak(), offpeak()], 60)).toEqual({
      pricePaise: 27000,
      coveredMinutes: 60,
    });
    expect(memberPrice(included, [offpeak(25000)], 0)).toEqual({
      pricePaise: 25000,
      coveredMinutes: 0,
    });
    expect(memberPrice(included, [offpeak()], 59).pricePaise).toBe(27000);
  });

  it('included hours: the hourly overage is pro-rated for shorter slots', () => {
    const half = (pricePaise: number): PricedSlot => ({
      pricePaise,
      daypart: 'offpeak',
      minutes: 30,
    });
    expect(memberPrice(included, [half(20000), half(20000)], 0).pricePaise).toBe(27000);
    expect(memberPrice(included, [half(10000)], 0).pricePaise).toBe(10000);
    expect(memberPrice(included, [half(20000), half(20000)], 30)).toEqual({
      pricePaise: 13500,
      coveredMinutes: 30,
    });
  });

  it('percent discount rounds down per slot', () => {
    const pct = { type: 'percent_discount', percent: 20 } as const;
    expect(memberPrice(pct, [offpeak(30000), peak(30001)]).pricePaise).toBe(48000);
    expect(memberPrice({ type: 'percent_discount', percent: 33 }, [offpeak(100)]).pricePaise).toBe(
      67,
    );
  });

  it('unlimited off-peak charges only discounted peak slots', () => {
    const unl = { type: 'unlimited_offpeak', peakPercent: 20 } as const;
    expect(memberPrice(unl, [offpeak(), peak()]).pricePaise).toBe(24000);
    expect(memberPrice(unl, [offpeak(), offpeak()]).pricePaise).toBe(0);
  });
});

describe('isMemberPassToken', () => {
  const encode = (value: object) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  it('recognises member passes and ignores other QR codes', () => {
    expect(isMemberPassToken(`${encode({ t: 'member', v: 1 })}.sig`)).toBe(true);
    expect(isMemberPassToken(`${encode({ t: 'child', v: 1 })}.sig`)).toBe(false);
    expect(isMemberPassToken(`${encode({ bid: 'x' })}.sig`)).toBe(false);
    expect(isMemberPassToken('not base64!.sig')).toBe(false);
    expect(isMemberPassToken('')).toBe(false);
  });
});

describe('planBenefitLines', () => {
  const t = en.membership;
  const plan = {
    sports: ['b1'],
    duration_days: 30,
    price_paise: 200000,
    benefit_type: 'included_hours',
    benefit_config: { hours: 8, overage_price_paise: 27000 },
    allows_recurring: false,
    max_freeze_days: 7,
  };
  const names = new Map([['b1', 'Badminton']]);

  it('lists covered sports, hours, effective rate and pause days', () => {
    expect(planBenefitLines(plan, 'en', t, names)).toEqual([
      'For Badminton',
      '30 days',
      '8 hours of play included',
      'about ₹250/hr',
      'Extra hours ₹270/hr',
      'Pause up to 7 days',
    ]);
  });

  it('marks Super plans and notes that the pool is separate', () => {
    const lines = planBenefitLines({ ...plan, sports: null, max_freeze_days: 0 }, 'en', t, names);
    expect(lines[0]).toBe(t.allSports);
    expect(lines.at(-1)).toBe(t.poolNotIncluded);
  });
});

describe('effectiveHourlyPaise', () => {
  it('matches the README plan table', () => {
    expect(effectiveHourlyPaise(200000, 8)).toBe(25000);
    expect(effectiveHourlyPaise(540000, 24)).toBe(22500);
    expect(effectiveHourlyPaise(960000, 48)).toBe(20000);
    expect(effectiveHourlyPaise(1800000, 96)).toBe(18750);
  });
});

describe('planInputSchema', () => {
  const base = {
    code: 'monthly',
    nameEn: 'Monthly',
    nameHi: 'मासिक',
    durationDays: '30',
    benefitType: 'included_hours',
    benefitValue: '8',
    maxFreezeDays: '7',
    sortOrder: '1',
  };
  const badminton = 'b0000000-0000-4000-8000-000000000001';

  it('treats missing (unticked) checkboxes as false', () => {
    const parsed = planInputSchema.parse({ ...base, sportIds: [badminton] });
    expect(parsed).toMatchObject({
      allowsRecurring: false,
      isActive: false,
      sports: [badminton],
    });
  });

  it('makes a Super plan (all sports) when “All sports” is ticked', () => {
    const parsed = planInputSchema.parse({ ...base, allSports: 'on', sportIds: [badminton] });
    expect(parsed.sports).toBeNull();
    expect(isSuperPlan(parsed)).toBe(true);
  });

  it('requires at least one sport otherwise', () => {
    const result = planInputSchema.safeParse(base);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('plan_sports_required');
  });
});

describe('recurringInputSchema', () => {
  it('derives the end time from the number of hours', () => {
    const parsed = recurringInputSchema.parse({
      resourceId: 'c0000000-0000-4000-8000-000000000001',
      dayOfWeek: '2',
      startTime: '20:00',
      hours: '2',
    });
    expect(parsed).toMatchObject({
      dayOfWeek: 2,
      startTime: '20:00',
      endTime: '22:00',
      overMidnight: false,
    });
  });
});
