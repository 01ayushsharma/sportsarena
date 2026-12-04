'use client';

import { getMessages, isLocale, reportError } from '@arena/shared';
import { useParams } from 'next/navigation';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  const params = useParams<{ locale: string }>();
  const messages = getMessages(isLocale(params.locale) ? params.locale : 'hi');

  useEffect(() => {
    void reportError(process.env.NEXT_PUBLIC_SENTRY_DSN, error, { platform: 'web-client' });
  }, [error]);

  return (
    <main className="mx-auto grid max-w-md flex-1 content-center gap-4 px-6 py-16 text-center">
      <h1 className="text-2xl">{messages.common.errorTitle}</h1>
      <p className="text-muted-foreground">{messages.errors.generic}</p>
      <Button onClick={reset} className="justify-self-center">
        {messages.common.tryAgain}
      </Button>
    </main>
  );
}
