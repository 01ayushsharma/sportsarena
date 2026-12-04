// Sends queued WhatsApp notifications (README §12). Invoke on a schedule with the service-role key,
// e.g. a Supabase scheduled trigger every minute. Retries are handled by the outbox in Postgres.
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  expoPushMessages,
  whatsAppTemplateMessage,
  type OutboxNotification,
} from '../../../packages/shared/src/notifications.ts';

const GRAPH_API = 'https://graph.facebook.com/v21.0';
const EXPO_PUSH_API = 'https://exp.host/--/api/v2/push/send';

function env(name: string): string | undefined {
  return Deno.env.get(name) || undefined;
}

Deno.serve(async (req) => {
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  // Only the scheduler (holding the service-role key) may trigger sends.
  if (!serviceKey || req.headers.get('Authorization') !== `Bearer ${serviceKey}`) {
    return new Response('forbidden', { status: 403 });
  }
  const token = env('WHATSAPP_TOKEN');
  const phoneNumberId = env('WHATSAPP_PHONE_NUMBER_ID');
  if (!token || !phoneNumberId) {
    // Leave everything queued until WhatsApp is configured.
    return new Response('whatsapp not configured', { status: 503 });
  }

  const supabase = createClient(env('SUPABASE_URL')!, serviceKey, {
    auth: { persistSession: false },
  });
  const { data, error } = await supabase.rpc('claim_notifications', { _limit: 20 });
  if (error) {
    console.error('claim_notifications failed', error);
    return new Response('claim failed', { status: 500 });
  }

  let sent = 0;
  for (const notification of (data ?? []) as (OutboxNotification & { user_id: string | null })[]) {
    let ok = false;
    let failure: string | null = null;
    try {
      const response = await fetch(`${GRAPH_API}/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(whatsAppTemplateMessage(notification)),
      });
      ok = response.ok;
      if (!ok) failure = `${response.status} ${(await response.text()).slice(0, 300)}`;
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
    }
    await supabase.rpc('finish_notification', { _id: notification.id, _ok: ok, _error: failure });
    if (ok) {
      sent += 1;
      if (notification.user_id) await sendPush(supabase, notification, notification.user_id);
    }
  }
  return new Response(JSON.stringify({ claimed: data?.length ?? 0, sent }), {
    headers: { 'Content-Type': 'application/json' },
  });
});

/** Best effort: a push to the user's devices alongside the WhatsApp message. */
async function sendPush(
  supabase: ReturnType<typeof createClient>,
  notification: OutboxNotification,
  userId: string,
) {
  const { data: rows } = await supabase.from('push_tokens').select('token').eq('user_id', userId);
  const tokens = ((rows ?? []) as { token: string }[]).map((r) => r.token);
  if (tokens.length === 0) return;
  try {
    const response = await fetch(EXPO_PUSH_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(expoPushMessages(notification, tokens)),
    });
    if (!response.ok) return;
    const { data: tickets } = (await response.json()) as {
      data?: { status: string; details?: { error?: string } }[];
    };
    // Uninstalled apps: forget their tokens so we stop sending to them.
    const gone = tokens.filter((_, i) => tickets?.[i]?.details?.error === 'DeviceNotRegistered');
    if (gone.length) await supabase.from('push_tokens').delete().in('token', gone);
  } catch (e) {
    console.error('expo push failed', e instanceof Error ? e.message : e);
  }
}
