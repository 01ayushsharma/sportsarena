'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { createClient } from '@/lib/supabase/client';

export function SignOutButton({
  loginPath,
  label,
  pendingLabel,
}: {
  loginPath: string;
  label: string;
  pendingLabel: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function signOut() {
    setPending(true);
    await createClient().auth.signOut();
    router.replace(loginPath);
    router.refresh();
  }

  return (
    <Button variant="outline" onClick={signOut} disabled={pending}>
      {pending ? pendingLabel : label}
    </Button>
  );
}
