import 'server-only';
import { roleSchema, type Role } from '@arena/shared';
import { createClient } from '@/lib/supabase/server';

export type CurrentProfile = {
  id: string;
  fullName: string | null;
  phone: string | null;
  roles: Role[];
};

/** Data access layer: the signed-in user's profile and roles, or null. Reads are RLS-scoped. */
export async function getCurrentProfile(): Promise<CurrentProfile | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const [profileResult, rolesResult] = await Promise.all([
    supabase.from('profiles').select('id, full_name, phone').eq('id', user.id).single(),
    supabase.from('user_roles').select('role').eq('user_id', user.id),
  ]);

  if (profileResult.error) throw profileResult.error;
  if (rolesResult.error) throw rolesResult.error;

  const roles = rolesResult.data
    .map((row) => roleSchema.safeParse(row.role))
    .flatMap((parsed) => (parsed.success ? [parsed.data] : []));

  return {
    id: profileResult.data.id,
    fullName: profileResult.data.full_name,
    phone: profileResult.data.phone,
    roles,
  };
}
