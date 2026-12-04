import { describe, expect, it } from 'vitest';
import {
  blockInputSchema,
  courtInputSchema,
  operatingHoursInputSchema,
  parseAppSettingValue,
  pricingRuleInputSchema,
  sportInputSchema,
  venueContactSchema,
} from './catalogue';

describe('venueContactSchema', () => {
  it('normalises phones, blanks to null and requires https map links', () => {
    expect(
      venueContactSchema.parse({
        addressEn: ' Near bus stand ',
        addressHi: '',
        phone: '98765 43210',
        whatsapp: '',
        email: 'hello@example.com',
        mapsUrl: 'https://maps.app.goo.gl/abc',
      }),
    ).toEqual({
      addressEn: 'Near bus stand',
      addressHi: null,
      phone: '+919876543210',
      whatsapp: null,
      email: 'hello@example.com',
      mapsUrl: 'https://maps.app.goo.gl/abc',
    });
    expect(venueContactSchema.safeParse({ mapsUrl: 'javascript:alert(1)' }).success).toBe(false);
    expect(venueContactSchema.safeParse({ mapsUrl: 'http://maps.example' }).success).toBe(false);
  });
});

const SPORT = '0c8b6f0e-0000-4000-8000-000000000001';
const COURT = '0c8b6f0e-0000-4000-8000-000000000002';

describe('sportInputSchema', () => {
  it('accepts a valid sport from form data', () => {
    expect(
      sportInputSchema.parse({
        slug: 'table_tennis',
        nameEn: 'Table tennis',
        nameHi: 'टेबल टेनिस',
        slotMinutes: '30',
        isActive: 'on',
        sortOrder: '2',
      }),
    ).toEqual({
      slug: 'table_tennis',
      nameEn: 'Table tennis',
      nameHi: 'टेबल टेनिस',
      slotMinutes: 30,
      isActive: true,
      sortOrder: 2,
      bookingMode: 'exclusive',
    });
    expect(
      sportInputSchema.parse({
        slug: 'swimming',
        nameEn: 'Swimming',
        nameHi: 'तैराकी',
        slotMinutes: '45',
        bookingMode: 'capacity',
      }).bookingMode,
    ).toBe('capacity');
  });

  it('rejects slot lengths that do not divide a day and bad slugs', () => {
    const base = { slug: 'pool', nameEn: 'Pool', nameHi: 'पूल', isActive: 'on' };
    expect(sportInputSchema.safeParse({ ...base, slotMinutes: '45' }).success).toBe(true);
    expect(sportInputSchema.safeParse({ ...base, slotMinutes: '50' }).success).toBe(false);
    expect(sportInputSchema.safeParse({ ...base, slug: 'Pool!', slotMinutes: '60' }).success).toBe(
      false,
    );
  });

  it('treats a missing checkbox as false', () => {
    const parsed = sportInputSchema.parse({
      slug: 'pool',
      nameEn: 'Pool',
      nameHi: 'पूल',
      slotMinutes: '60',
    });
    expect(parsed.isActive).toBe(false);
  });
});

describe('courtInputSchema', () => {
  it('defaults capacity and sort order', () => {
    expect(
      courtInputSchema.parse({ sportId: SPORT, nameEn: 'Court 5', nameHi: 'कोर्ट 5' }),
    ).toMatchObject({
      capacity: 1,
      sortOrder: 0,
      isActive: false,
    });
  });
});

describe('operatingHoursInputSchema', () => {
  it('requires closing after opening', () => {
    const base = { sportId: SPORT, dayOfWeek: '1', openTime: '06:00' };
    expect(operatingHoursInputSchema.safeParse({ ...base, closeTime: '22:00' }).success).toBe(true);
    expect(operatingHoursInputSchema.safeParse({ ...base, closeTime: '06:00' }).success).toBe(
      false,
    );
    expect(
      operatingHoursInputSchema.safeParse({ ...base, dayOfWeek: '7', closeTime: '22:00' }).success,
    ).toBe(false);
  });
});

describe('pricingRuleInputSchema', () => {
  const base = {
    sportId: SPORT,
    resourceId: '',
    dayOfWeek: '',
    startTime: '17:00',
    endTime: '20:00',
    daypart: 'peak',
    pricePaise: '300',
    validFrom: '',
    validTo: '',
    isActive: 'on',
  };

  it('converts rupees to paise and blanks to null', () => {
    expect(pricingRuleInputSchema.parse(base)).toMatchObject({
      pricePaise: 30000,
      resourceId: null,
      dayOfWeek: null,
      validFrom: null,
    });
    expect(pricingRuleInputSchema.parse({ ...base, pricePaise: '249.50' }).pricePaise).toBe(24950);
  });

  it('rejects invalid windows, dates, prices and orphan court rules', () => {
    expect(pricingRuleInputSchema.safeParse({ ...base, endTime: '16:00' }).success).toBe(false);
    expect(
      pricingRuleInputSchema.safeParse({ ...base, validFrom: '2026-12-31', validTo: '2026-12-01' })
        .success,
    ).toBe(false);
    expect(pricingRuleInputSchema.safeParse({ ...base, pricePaise: '-1' }).success).toBe(false);
    expect(
      pricingRuleInputSchema.safeParse({ ...base, sportId: '', resourceId: COURT }).success,
    ).toBe(false);
  });

  it('allows a venue-wide default rule and an end time of 24:00', () => {
    expect(
      pricingRuleInputSchema.safeParse({ ...base, sportId: '', endTime: '24:00' }).success,
    ).toBe(true);
  });
});

describe('blockInputSchema', () => {
  it('requires a positive time window', () => {
    const base = { resourceId: COURT, date: '2026-11-02', startTime: '10:00' };
    expect(blockInputSchema.safeParse({ ...base, endTime: '12:00' }).success).toBe(true);
    expect(blockInputSchema.safeParse({ ...base, endTime: '09:00' }).success).toBe(false);
    expect(
      blockInputSchema.safeParse({ ...base, date: '02/11/2026', endTime: '12:00' }).success,
    ).toBe(false);
  });
});

describe('parseAppSettingValue', () => {
  it('validates integer ranges and booleans', () => {
    expect(parseAppSettingValue('booking.hold_minutes', '10')).toBe(10);
    expect(parseAppSettingValue('booking.hold_minutes', '0')).toBeNull();
    expect(parseAppSettingValue('booking.hold_minutes', '2.5')).toBeNull();
    expect(parseAppSettingValue('booking.window_days.member', '7')).toBe(7);
    expect(parseAppSettingValue('pricing.price_includes_tax', 'on')).toBe(true);
    expect(parseAppSettingValue('pricing.price_includes_tax', undefined)).toBe(false);
  });
});
