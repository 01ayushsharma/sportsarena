import { formatMessage, type Locale, type Messages } from '@arena/shared';
import QRCode from 'qrcode';
import { issueCheckinToken } from '@/lib/booking';
import { formatTime } from '@/lib/format';

/** Server-rendered QR for a confirmed booking, plus the 6-digit fallback code. */
export async function CheckinQr({
  bookingId,
  code,
  startsAt,
  beforeMinutes,
  afterMinutes,
  timeZone,
  locale,
  messages,
}: {
  bookingId: string;
  code: string | null;
  startsAt: Date;
  beforeMinutes: number;
  afterMinutes: number;
  timeZone: string;
  locale: Locale;
  messages: Messages['checkout'];
}) {
  const token = await issueCheckinToken(bookingId);
  // The token is our own base64url text, so the generated SVG contains no user-controlled markup.
  const svg = await QRCode.toString(token, {
    type: 'svg',
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: '#0B1F3A', light: '#FFFFFF' },
  });
  const from = new Date(startsAt.getTime() - beforeMinutes * 60_000);
  const to = new Date(startsAt.getTime() + afterMinutes * 60_000);

  return (
    <figure className="grid justify-items-center gap-3 rounded-lg bg-primary p-5 text-primary-foreground">
      <div
        role="img"
        aria-label={messages.qrAlt}
        className="w-56 max-w-full rounded-md bg-white p-2 [&_svg]:h-auto [&_svg]:w-full"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      {code && (
        <figcaption className="text-center">
          <span className="block text-xs uppercase tracking-wide text-primary-foreground/80">
            {messages.checkinCode}
          </span>
          <span className="font-heading text-3xl font-bold tracking-[0.3em] text-cta">{code}</span>
        </figcaption>
      )}
      <p className="text-center text-xs text-primary-foreground/80">
        {formatMessage(messages.qrWindow, {
          from: formatTime(from, locale, timeZone),
          to: formatTime(to, locale, timeZone),
        })}
      </p>
    </figure>
  );
}
