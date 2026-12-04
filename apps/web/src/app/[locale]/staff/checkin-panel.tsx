'use client';

import {
  formatMessage,
  isMemberPassToken,
  queuedScanSchema,
  type CheckInOutcome,
  type CounterBooking,
  type ErrorCode,
  type Locale,
  type Messages,
  type QueuedScan,
} from '@arena/shared';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
} from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  checkInByToken,
  checkInManually,
  markNoShow,
  searchCounter,
  verifyMemberPass,
} from './actions';

type PanelMessages = {
  staff: Messages['staff'];
  errors: Messages['errors'];
  status: Messages['bookings']['status'];
};
type Banner = { ok: boolean; title: string; detail?: string };

const QUEUE_KEY = 'arena.staff.scanQueue';

function readQueue(): QueuedScan[] {
  try {
    const parsed = queuedScanSchema
      .array()
      .safeParse(JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]'));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: QueuedScan[]) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  window.dispatchEvent(new Event(QUEUE_KEY));
}

function subscribeQueue(onChange: () => void) {
  window.addEventListener(QUEUE_KEY, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(QUEUE_KEY, onChange);
    window.removeEventListener('storage', onChange);
  };
}

const noSubscription = () => () => {};
const canScan = () => 'BarcodeDetector' in window && Boolean(navigator.mediaDevices?.getUserMedia);

type Detector = { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorConstructor = new (options: { formats: string[] }) => Detector;

export function CheckInPanel({
  locale,
  timeZone,
  courtNames,
  initialRows,
  messages,
}: {
  locale: Locale;
  timeZone: string;
  courtNames: Record<string, string>;
  initialRows: CounterBooking[];
  messages: PanelMessages;
}) {
  const t = messages.staff;
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState(initialRows);
  const [banner, setBanner] = useState<Banner | null>(null);
  const queued = useSyncExternalStore(
    subscribeQueue,
    () => readQueue().length,
    () => 0,
  );
  const [pending, startAction] = useTransition();

  const describe = useCallback(
    (outcome: CheckInOutcome): Banner => ({
      ok: outcome.result === 'checked_in',
      title: t.results[outcome.result],
      detail:
        outcome.starts_at && outcome.resource_id
          ? `${outcome.customer_name ?? ''} · ${courtNames[outcome.resource_id] ?? ''} · ${formatTime(new Date(outcome.starts_at), locale, timeZone)}`
          : undefined,
    }),
    [courtNames, locale, t.results, timeZone],
  );
  const showError = useCallback(
    (error: ErrorCode) => setBanner({ ok: false, title: messages.errors[error] }),
    [messages.errors],
  );

  const reload = useCallback(
    async (q: string) => {
      const result = await searchCounter(q);
      if (result.status === 'ok') setRows(result.rows);
      else showError(result.error);
    },
    [showError],
  );

  const submitScan = useCallback(
    async (scan: QueuedScan, replay: boolean) => {
      try {
        const result = await checkInByToken(scan.token, replay ? scan.scannedAt : undefined);
        if (result.status === 'ok') setBanner(describe(result.outcome));
        else showError(result.error);
        return true;
      } catch {
        // Network failure: keep the scan (with its scan time) and retry when back online.
        writeQueue([...readQueue(), scan]);
        setBanner({ ok: false, title: messages.errors.network });
        return false;
      }
    },
    [describe, messages.errors.network, showError],
  );

  const flushQueue = useCallback(async () => {
    const pendingScans = readQueue();
    if (pendingScans.length === 0) return;
    writeQueue([]);
    for (const scan of pendingScans) {
      if (!(await submitScan(scan, true))) break;
    }
    await reload(query);
  }, [query, reload, submitScan]);

  useEffect(() => {
    const onOnline = () => void flushQueue();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [flushQueue]);

  function onScan(token: string) {
    const scan = { token, scannedAt: new Date().toISOString() };
    if (isMemberPassToken(token)) {
      // Member passes expire within a minute, so they are checked live and never queued.
      startAction(async () => {
        const result = await verifyMemberPass(token);
        if (result.status === 'error') {
          showError(result.error);
          return;
        }
        setBanner({
          ok: result.valid,
          title: result.valid ? t.memberValid : t.memberInvalid,
          detail: formatMessage(t.memberDetail, {
            name: result.name ?? '',
            plan: (locale === 'hi' ? result.planHi : result.planEn) ?? '-',
            date: result.endDate ?? '-',
          }),
        });
      });
      return;
    }
    startAction(async () => {
      if (!navigator.onLine) {
        writeQueue([...readQueue(), scan]);
        setBanner({ ok: false, title: formatMessage(t.queued, { count: readQueue().length }) });
        return;
      }
      await submitScan(scan, false);
      await reload(query);
    });
  }

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startAction(() => reload(query));
  }

  function onCheckIn(row: CounterBooking) {
    startAction(async () => {
      const result = await checkInManually(row.booking_id);
      if (result.status === 'ok') setBanner(describe(result.outcome));
      else showError(result.error);
      await reload(query);
    });
  }

  function onNoShow(row: CounterBooking) {
    if (!window.confirm(formatMessage(t.noShowConfirm, { name: row.customer_name ?? '' }))) return;
    startAction(async () => {
      const result = await markNoShow(row.booking_id);
      if (result.status === 'ok') {
        setBanner({
          ok: true,
          title: result.result === 'restricted' ? t.noShowRestricted : t.noShowDone,
        });
      } else {
        showError(result.error);
      }
      await reload(query);
    });
  }

  return (
    <section className="grid gap-4" aria-labelledby="checkin-title">
      <h2 id="checkin-title" className="text-lg">
        {t.checkIn}
      </h2>
      <QrScanner
        onScan={onScan}
        labels={{ scan: t.scan, stop: t.stopScan, unsupported: t.scanUnsupported }}
      />
      {queued > 0 && (
        <p className="text-sm font-medium">{formatMessage(t.queued, { count: queued })}</p>
      )}
      {banner && (
        <div
          role="status"
          className={cn(
            'rounded-lg p-4',
            banner.ok ? 'bg-cta text-cta-foreground' : 'bg-destructive-text text-white',
          )}
        >
          <p className="text-lg font-bold">{banner.title}</p>
          {banner.detail && <p className="text-sm">{banner.detail}</p>}
        </div>
      )}
      <form onSubmit={onSearch} className="flex gap-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.search}
          aria-label={t.search}
          maxLength={80}
          autoComplete="off"
        />
        <Button type="submit" variant="primary" disabled={pending}>
          {t.searchButton}
        </Button>
      </form>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{t.noResults}</p>
      ) : (
        <ul className="grid gap-2">
          {rows.map((row) => {
            const started = new Date(row.starts_at) <= new Date();
            return (
              <li
                key={row.booking_id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
              >
                <div className="text-sm">
                  <p className="font-semibold">
                    {formatTime(new Date(row.starts_at), locale, timeZone)}–
                    {formatTime(new Date(row.ends_at), locale, timeZone)} ·{' '}
                    {courtNames[row.resource_id] ?? ''}
                  </p>
                  <p>
                    {row.customer_name ?? ''}{' '}
                    <span className="text-muted-foreground">{row.customer_phone ?? ''}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">{messages.status[row.status]}</p>
                </div>
                {row.status === 'confirmed' && (
                  <div className="flex gap-2">
                    <Button size="sm" disabled={pending} onClick={() => onCheckIn(row)}>
                      {t.checkInButton}
                    </Button>
                    {started && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        onClick={() => onNoShow(row)}
                      >
                        {t.noShowButton}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Camera scanner using the browser's BarcodeDetector (Chrome on Android). The mobile app is primary. */
export function QrScanner({
  onScan,
  labels,
}: {
  onScan: (token: string) => void;
  labels: { scan: string; stop: string; unsupported: string };
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onScanRef = useRef(onScan);
  const [active, setActive] = useState(false);
  const supported = useSyncExternalStore(noSubscription, canScan, () => true);

  useEffect(() => {
    onScanRef.current = onScan;
  });

  useEffect(() => {
    if (!active) return;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const Detector = (window as unknown as { BarcodeDetector: DetectorConstructor })
      .BarcodeDetector;
    const detector = new Detector({ formats: ['qr_code'] });

    async function start() {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const video = videoRef.current;
      if (!video || stopped) return;
      video.srcObject = stream;
      await video.play();
      const tick = async () => {
        if (stopped) return;
        const codes = await detector.detect(video).catch(() => []);
        const value = codes[0]?.rawValue;
        if (value) {
          setActive(false);
          onScanRef.current(value);
          return;
        }
        timer = setTimeout(tick, 250);
      };
      void tick();
    }
    start().catch(() => setActive(false));

    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [active]);

  if (!supported) return <p className="text-sm text-muted-foreground">{labels.unsupported}</p>;
  return (
    <div className="grid gap-2">
      <Button size="lg" onClick={() => setActive((a) => !a)}>
        {active ? labels.stop : labels.scan}
      </Button>
      {active && (
        <video
          ref={videoRef}
          muted
          playsInline
          className="aspect-square w-full max-w-sm rounded-lg bg-black object-cover"
        />
      )}
    </div>
  );
}
