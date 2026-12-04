import { roleSchema, type Role } from '@arena/shared';
import type { Session } from '@supabase/supabase-js';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { supabase } from '@/lib/supabase';

type Profile = { userId: string; fullName: string | null; roles: Role[] };

type SessionState = {
  isLoading: boolean;
  session: Session | null;
  profile: Profile | null;
  profileError: string | null;
  refreshProfile: () => Promise<void>;
};

const SessionContext = createContext<SessionState | null>(null);

async function fetchProfile(userId: string): Promise<Profile> {
  const [profileResult, rolesResult] = await Promise.all([
    supabase.from('profiles').select('full_name').eq('id', userId).single(),
    supabase.from('user_roles').select('role').eq('user_id', userId),
  ]);
  if (profileResult.error) throw profileResult.error;
  if (rolesResult.error) throw rolesResult.error;

  const roles = rolesResult.data
    .map((row) => roleSchema.safeParse(row.role))
    .flatMap((parsed) => (parsed.success ? [parsed.data] : []));

  return { userId, fullName: profileResult.data.full_name, roles };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [loadedProfile, setLoadedProfile] = useState<Profile | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const userId = session?.user.id ?? null;

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setSessionLoaded(true);
    });
    // Only set state here: calling Supabase inside this callback can deadlock the auth client.
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!userId) return;
    try {
      setLoadedProfile(await fetchProfile(userId));
      setProfileError(null);
    } catch (cause) {
      setProfileError(cause instanceof Error ? cause.message : 'Could not load your profile.');
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetchProfile(userId)
      .then((profile) => {
        if (!active) return;
        setLoadedProfile(profile);
        setProfileError(null);
      })
      .catch((cause: unknown) => {
        if (active) {
          setProfileError(cause instanceof Error ? cause.message : 'Could not load your profile.');
        }
      });
    return () => {
      active = false;
    };
  }, [userId]);

  const profile = loadedProfile?.userId === userId ? loadedProfile : null;
  const isLoading = !sessionLoaded || (userId !== null && profile === null && !profileError);

  const value = useMemo(
    () => ({ isLoading, session, profile, profileError, refreshProfile }),
    [isLoading, session, profile, profileError, refreshProfile],
  );

  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionState {
  const value = use(SessionContext);
  if (!value) throw new Error('useSession must be used within a SessionProvider');
  return value;
}
