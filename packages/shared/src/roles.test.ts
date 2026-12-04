import { describe, expect, it } from 'vitest';
import { hasRole, isStaffOrAdmin, roleSchema } from './roles';

describe('roles', () => {
  it('accepts only stored roles', () => {
    expect(roleSchema.safeParse('admin').success).toBe(true);
    expect(roleSchema.safeParse('member').success).toBe(false);
    expect(roleSchema.safeParse('parent').success).toBe(false);
  });

  it('checks role membership', () => {
    expect(hasRole(['customer', 'coach'], 'coach')).toBe(true);
    expect(hasRole(['customer'], 'admin')).toBe(false);
  });

  it('identifies staff or admin', () => {
    expect(isStaffOrAdmin(['customer', 'staff'])).toBe(true);
    expect(isStaffOrAdmin(['admin'])).toBe(true);
    expect(isStaffOrAdmin(['customer', 'coach'])).toBe(false);
  });
});
