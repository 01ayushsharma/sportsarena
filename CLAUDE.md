Project: see README.md (authoritative). Stack: TypeScript, Next.js, Expo, Supabase, Razorpay.
Rules:

- Money = integer paise. Time = timestamptz, display Asia/Kolkata.
- Never bypass RLS from clients. Sensitive writes via Edge Functions/SECURITY DEFINER RPCs.
- Business rules live in packages/shared (pure functions) AND are enforced in the DB.
- Every migration is a new file in supabase/migrations; never edit applied migrations.
- Write tests with every feature. Run lint + typecheck + tests before saying "done".
- Work in small PR-sized steps; explain assumptions; ask before changing the stack or schema meaningfully.
