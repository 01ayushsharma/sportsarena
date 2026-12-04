// Dependency-free Sentry reporting (README §16 Phase 7) usable from Next.js, Expo and Deno.
// Only the error name, message, stack and a few tags are sent: never request bodies or PII.

export type SentryTarget = { endpoint: string; publicKey: string; dsn: string };

/** `https://<key>@<host>/<projectId>` → the envelope endpoint, or null when unset/invalid. */
export function parseSentryDsn(dsn: string | undefined | null): SentryTarget | null {
  if (!dsn) return null;
  let url: URL;
  try {
    url = new URL(dsn);
  } catch {
    return null;
  }
  const projectId = url.pathname.replace(/^\/+|\/+$/g, '');
  if (url.protocol !== 'https:' || !url.username || !/^\d+$/.test(projectId)) return null;
  return {
    endpoint: `https://${url.host}/api/${projectId}/envelope/`,
    publicKey: url.username,
    dsn,
  };
}

export type ErrorContext = {
  platform: 'web-server' | 'web-client' | 'mobile' | 'edge';
  environment?: string;
  release?: string;
  tags?: Record<string, string>;
};

const MAX_TEXT = 4000;
const PHONE = /\+?\d[\d\s-]{8,}\d/g;

/** Strips phone-number-like strings so customer numbers never leave the system. */
export function scrub(text: string): string {
  return text.slice(0, MAX_TEXT).replace(PHONE, '[phone]');
}

function eventId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function sentryEnvelope(error: unknown, context: ErrorContext, now = new Date()): string {
  const err = error instanceof Error ? error : new Error(String(error));
  const id = eventId();
  const event = {
    event_id: id,
    timestamp: now.getTime() / 1000,
    platform: 'javascript',
    level: 'error',
    environment: context.environment ?? 'production',
    release: context.release,
    tags: { platform: context.platform, ...context.tags },
    exception: {
      values: [
        {
          type: err.name,
          value: scrub(err.message),
          stacktrace: err.stack ? { frames: [{ filename: scrub(err.stack) }] } : undefined,
        },
      ],
    },
  };
  return [
    JSON.stringify({ event_id: id, sent_at: now.toISOString() }),
    JSON.stringify({ type: 'event' }),
    JSON.stringify(event),
  ].join('\n');
}

/** Fire-and-forget; reporting must never throw or block the user. */
export async function reportError(
  dsn: string | undefined | null,
  error: unknown,
  context: ErrorContext,
): Promise<void> {
  const target = parseSentryDsn(dsn);
  if (!target) return;
  try {
    await fetch(target.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${target.publicKey}, sentry_client=sports-arena/1.0`,
      },
      body: sentryEnvelope(error, context),
    });
  } catch {
    // Offline or blocked: nothing else to do.
  }
}
