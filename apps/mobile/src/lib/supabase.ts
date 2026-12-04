import 'expo-sqlite/localStorage/install';
import type { Database } from '@arena/shared';
import { createClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';
import { env } from '@/lib/env';

export const supabase = createClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
  auth: {
    storage: localStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Only refresh tokens while the app is in the foreground.
AppState.addEventListener('change', (state) => {
  if (state === 'active') supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
});
