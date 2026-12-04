import { z } from 'zod';

const envSchema = z.object({
  supabaseUrl: z.url(),
  supabaseAnonKey: z.string().min(1),
  sentryDsn: z.string().optional(),
});

// EXPO_PUBLIC_* must be referenced literally so Metro inlines them.
export const env = envSchema.parse({
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
  sentryDsn: process.env.EXPO_PUBLIC_SENTRY_DSN || undefined,
});
