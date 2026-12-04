'use client';

import { ERROR_CODES, type ErrorCode, type Messages } from '@arena/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { createClient } from '@/lib/supabase/client';

async function codeFrom(error: unknown): Promise<ErrorCode> {
  const context = (error as { context?: unknown } | null)?.context;
  if (!(context instanceof Response)) return 'network';
  try {
    const { code } = (await context.json()) as { code?: unknown };
    return typeof code === 'string' && (ERROR_CODES as readonly string[]).includes(code)
      ? (code as ErrorCode)
      : 'generic';
  } catch {
    return 'generic';
  }
}

/** DPDP "deletion on request": two-step confirm, then the account-delete Edge Function. */
export function DeleteAccount({
  homePath,
  messages,
}: {
  homePath: string;
  messages: { account: Messages['account']; errors: Messages['errors'] };
}) {
  const t = messages.account;
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);

  async function remove() {
    setPending(true);
    setError(null);
    const supabase = createClient();
    const { error: fnError } = await supabase.functions.invoke('account-delete', { body: {} });
    if (fnError) {
      setError(await codeFrom(fnError));
      setPending(false);
      return;
    }
    await supabase.auth.signOut();
    router.replace(homePath);
    router.refresh();
  }

  return (
    <div className="grid gap-2 border-t pt-4">
      <p className="text-sm text-muted-foreground">{t.deleteHint}</p>
      {confirming ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" disabled={pending} onClick={remove}>
            {t.deleteConfirm}
          </Button>
          <Button variant="ghost" disabled={pending} onClick={() => setConfirming(false)}>
            {t.deleteCancel}
          </Button>
        </div>
      ) : (
        <Button
          variant="link"
          className="justify-self-start px-0"
          onClick={() => setConfirming(true)}
        >
          {t.deleteAccount}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive-text">
          {messages.errors[error]}
        </p>
      )}
    </div>
  );
}
