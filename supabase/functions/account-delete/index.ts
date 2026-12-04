// Account deletion on request (README §13, DPDP Act). The database anonymises the profile as the
// signed-in user; then the auth user is soft-deleted so the phone number can sign up afresh.
import { createClient } from 'npm:@supabase/supabase-js@2';

function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`missing env ${name}`);
  return value;
}

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((o) => o.trim());
  return {
    'Access-Control-Allow-Origin': origin && allowed.includes(origin) ? origin : 'null',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req.headers.get('Origin'));
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json({ code: 'invalid_input' }, 405, cors);

  const authorization = req.headers.get('Authorization');
  if (!authorization) return json({ code: 'forbidden' }, 401, cors);

  const asUser = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const { data: userData, error: userError } = await asUser.auth.getUser();
  if (userError || !userData.user) return json({ code: 'forbidden' }, 401, cors);

  const { error } = await asUser.rpc('request_account_deletion');
  if (error) {
    const code = error.code === 'P0001' && error.message ? error.message : 'generic';
    return json({ code }, 409, cors);
  }

  const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false },
  });
  const { error: deleteError } = await admin.auth.admin.deleteUser(userData.user.id, true);
  if (deleteError) {
    console.error('soft delete failed', userData.user.id, deleteError.message);
    return json({ code: 'generic' }, 500, cors);
  }
  return json({ ok: true }, 200, cors);
});
