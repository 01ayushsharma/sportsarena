import { describe, expect, it } from 'vitest';
import { resolvePrice, type PricingRule } from './pricing';
import { zonedTimeToUtc } from './time';

const IST = 'Asia/Kolkata';
const SPORT = 'sport-badminton';
const COURT1 = 'court-1';
const COURT2 = 'court-2';

const rule = (overrides: Partial<PricingRule> & Pick<PricingRule, 'id'>): PricingRule => ({
  sportId: SPORT,
  resourceId: null,
  dayOfWeek: null,
  startTime: '06:00:00',
  endTime: '22:00:00',
  daypart: 'offpeak',
  pricePaise: 30000,
  validFrom: null,
  validTo: null,
  isActive: true,
  ...overrides,
});

// Launch configuration from README §7.1 / §15.
const launch = [
  rule({ id: 'offpeak' }),
  rule({ id: 'peak', startTime: '17:00:00', endTime: '20:00:00', daypart: 'peak' }),
];

const at = (rules: PricingRule[], date: string, from: string, to: string, resourceId = COURT1) =>
  resolvePrice(rules, {
    resourceId,
    sportId: SPORT,
    startsAt: zonedTimeToUtc(date, from, IST),
    endsAt: zonedTimeToUtc(date, to, IST),
    timeZone: IST,
  });

// 2026-11-02 is a Monday; 2026-11-01 is a Sunday.
describe('resolvePrice (launch prices)', () => {
  it('is ₹300 off-peak and ₹300 peak', () => {
    expect(at(launch, '2026-11-02', '10:00', '11:00')).toEqual({
      pricePaise: 30000,
      daypart: 'offpeak',
      ruleId: 'offpeak',
    });
    expect(at(launch, '2026-11-02', '17:00', '18:00')).toMatchObject({ daypart: 'peak' });
    expect(at(launch, '2026-11-02', '19:00', '20:00')).toMatchObject({ daypart: 'peak' });
    expect(at(launch, '2026-11-02', '20:00', '21:00')).toMatchObject({ daypart: 'offpeak' });
  });

  it('has no price outside the configured windows', () => {
    expect(at(launch, '2026-11-02', '22:00', '23:00')).toBeNull();
    expect(at(launch, '2026-11-02', '05:00', '06:00')).toBeNull();
  });

  it('treats a slot that straddles peak as off-peak (must fit wholly inside a rule)', () => {
    expect(at(launch, '2026-11-02', '16:30', '17:30')).toMatchObject({ daypart: 'offpeak' });
  });
});

describe('resolvePrice (specificity)', () => {
  const rules = [
    ...launch,
    rule({
      id: 'court1',
      resourceId: COURT1,
      startTime: '06:00:00',
      endTime: '12:00:00',
      pricePaise: 25000,
    }),
    rule({ id: 'sunday', dayOfWeek: 0, daypart: 'peak', pricePaise: 35000 }),
    rule({
      id: 'venue',
      sportId: null,
      startTime: '00:00:00',
      endTime: '24:00:00',
      pricePaise: 99900,
    }),
  ];

  it('prefers a court rule over a sport rule', () => {
    expect(at(rules, '2026-11-02', '10:00', '11:00', COURT1)?.pricePaise).toBe(25000);
    expect(at(rules, '2026-11-02', '10:00', '11:00', COURT2)?.pricePaise).toBe(30000);
  });

  it('prefers a day-of-week rule over an every-day rule', () => {
    expect(at(rules, '2026-11-01', '10:00', '11:00', COURT2)?.pricePaise).toBe(35000);
    expect(at(rules, '2026-11-01', '10:00', '11:00', COURT1)?.pricePaise).toBe(25000);
  });

  it('falls back to the venue default rule', () => {
    expect(at(rules, '2026-11-02', '23:00', '24:00')?.pricePaise).toBe(99900);
  });
});

describe('resolvePrice (validity)', () => {
  it('honours validity dates and the active flag', () => {
    const rules = [
      ...launch,
      rule({
        id: 'dec',
        startTime: '10:00:00',
        endTime: '11:00:00',
        pricePaise: 20000,
        validFrom: '2026-12-01',
        validTo: '2026-12-31',
      }),
      rule({
        id: 'off',
        startTime: '10:00:00',
        endTime: '11:00:00',
        pricePaise: 10000,
        isActive: false,
      }),
    ];
    expect(at(rules, '2026-11-30', '10:00', '11:00')?.pricePaise).toBe(30000);
    expect(at(rules, '2026-12-15', '10:00', '11:00')?.pricePaise).toBe(20000);
    expect(at(rules, '2027-01-01', '10:00', '11:00')?.pricePaise).toBe(30000);
  });

  it('rejects empty or reversed ranges', () => {
    expect(at(launch, '2026-11-02', '11:00', '10:00')).toBeNull();
  });
});
