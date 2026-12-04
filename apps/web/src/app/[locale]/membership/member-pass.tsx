'use client';

import type { Messages } from '@arena/shared';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { issueMemberPass } from '@/lib/membership-actions';

/** Rotating member QR (README §11): refreshed before each token expires. */
export function MemberPass({
  refreshSeconds,
  messages,
}: {
  refreshSeconds: number;
  messages: Messages['membership'];
}) {
  const [svg, setSvg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function refresh() {
      const token = await issueMemberPass();
      if (!active || !token) return;
      // Our own base64url token, so the SVG contains no user-controlled markup.
      const markup = await QRCode.toString(token, {
        type: 'svg',
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#0B1F3A', light: '#FFFFFF' },
      });
      if (active) setSvg(markup);
    }
    void refresh();
    const timer = setInterval(() => void refresh(), Math.max(refreshSeconds - 10, 20) * 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [refreshSeconds]);

  return (
    <figure className="grid justify-items-center gap-2 rounded-lg bg-primary p-4 text-primary-foreground">
      <figcaption className="font-semibold">{messages.passTitle}</figcaption>
      {svg ? (
        <div
          role="img"
          aria-label={messages.passTitle}
          className="w-48 rounded-md bg-white p-2 [&_svg]:h-auto [&_svg]:w-full"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <div className="size-48 animate-pulse rounded-md bg-white/20" />
      )}
      <p className="max-w-xs text-center text-xs text-primary-foreground/80">{messages.passHint}</p>
    </figure>
  );
}
