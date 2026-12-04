import { describe, expect, it } from 'vitest';
import {
  ageOn,
  batchInputSchema,
  childInputSchema,
  enrolInputSchema,
  schoolInputSchema,
} from './academy';

describe('ageOn', () => {
  it('counts whole years like Postgres age()', () => {
    expect(ageOn('2016-10-26', '2026-10-26')).toBe(10);
    expect(ageOn('2016-10-27', '2026-10-26')).toBe(9);
    expect(ageOn('2016-02-29', '2026-02-28')).toBe(9);
    expect(ageOn('2016-02-29', '2026-03-01')).toBe(10);
  });
});

describe('academy schemas', () => {
  it('normalises child details', () => {
    const child = childInputSchema.parse({
      fullName: ' Aarav ',
      dob: '2016-05-01',
      gender: 'male',
      school: '',
      emergencyContact: '98111 11111',
      medicalNotes: '',
    });
    expect(child).toEqual({
      fullName: 'Aarav',
      dob: '2016-05-01',
      gender: 'male',
      school: null,
      emergencyContact: '+919811111111',
      medicalNotes: null,
    });
  });

  it('requires consent to enrol', () => {
    const base = {
      batchId: 'b0000000-0000-4000-8000-000000000001',
      childId: 'b0000000-0000-4000-8000-000000000002',
      schoolCode: '',
    };
    const missing = enrolInputSchema.safeParse(base);
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0]?.message).toBe('consent_required');
    expect(enrolInputSchema.parse({ ...base, consent: 'on' })).toMatchObject({
      schoolCode: null,
      photoConsent: false,
    });
  });

  it('requires female staff for girls-only batches and a sane age range', () => {
    const base = {
      sportId: 'b0000000-0000-4000-8000-000000000001',
      nameEn: 'Girls',
      nameHi: 'लड़कियाँ',
      ageMin: '8',
      ageMax: '12',
      level: 'beginner',
      coachId: '',
      capacity: '12',
      monthlyFee: '1500',
      girlsOnly: 'on',
      isActive: 'on',
    };
    expect(batchInputSchema.safeParse(base).error?.issues[0]?.message).toBe(
      'female_staff_required',
    );
    expect(batchInputSchema.parse({ ...base, femaleStaffConfirmed: 'on' })).toMatchObject({
      monthlyFee: 150000,
      coachId: null,
    });
    expect(
      batchInputSchema.safeParse({ ...base, femaleStaffConfirmed: 'on', ageMax: '7' }).success,
    ).toBe(false);
  });

  it('upper-cases school codes', () => {
    expect(
      schoolInputSchema.parse({ name: 'DPS', code: 'dps26', discountPercent: '20' }).code,
    ).toBe('DPS26');
    expect(
      schoolInputSchema.safeParse({ name: 'DPS', code: 'd-1', discountPercent: '20' }).success,
    ).toBe(false);
  });
});
