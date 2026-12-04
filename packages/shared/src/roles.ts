import { z } from 'zod';

/** Roles stored in `user_roles`. `member` and `parent` are derived, not stored (README §3). */
export const ROLES = ['customer', 'staff', 'coach', 'admin'] as const;

export const roleSchema = z.enum(ROLES);

export type Role = z.infer<typeof roleSchema>;

export function hasRole(roles: readonly Role[], role: Role): boolean {
  return roles.includes(role);
}

export function isStaffOrAdmin(roles: readonly Role[]): boolean {
  return hasRole(roles, 'staff') || hasRole(roles, 'admin');
}
