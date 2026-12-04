/** Minutes since local midnight for "HH:MM" or "HH:MM:SS" (24:00 allowed as end of day). */
export function timeToMinutes(time: string): number {
  const match = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(time);
  if (!match) throw new RangeError(`invalid time: ${time}`);
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 24 || minutes > 59 || (hours === 24 && minutes > 0)) {
    throw new RangeError(`invalid time: ${time}`);
  }
  return hours * 60 + minutes;
}

export function minutesToTime(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export type LocalDateTime = {
  /** YYYY-MM-DD in the venue timezone. */
  date: string;
  /** 0 = Sunday ... 6 = Saturday (matches Postgres extract(dow)). */
  dayOfWeek: number;
  /** Minutes since local midnight. */
  minutes: number;
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function toLocalDateTime(instant: Date, timeZone: string): LocalDateTime {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    dayOfWeek: WEEKDAYS.indexOf(parts.weekday ?? ''),
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

/** UTC instant for a wall-clock date/time in `timeZone` (e.g. "2026-11-02", "17:00", "Asia/Kolkata"). */
export function zonedTimeToUtc(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  const minutes = timeToMinutes(time);
  const guess = Date.UTC(year!, month! - 1, day!, 0, minutes);
  // Correct by the zone offset at that moment (twice, to settle across DST edges).
  let instant = guess;
  for (let i = 0; i < 2; i++) {
    const local = toLocalDateTime(new Date(instant), timeZone);
    const [ly, lm, ld] = local.date.split('-').map(Number);
    const asUtc = Date.UTC(ly!, lm! - 1, ld!, 0, local.minutes);
    instant += guess - asUtc;
  }
  return new Date(instant);
}

/** YYYY-MM-DD shifted by whole days (calendar arithmetic, timezone-free). */
export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, day! + days)).toISOString().slice(0, 10);
}

export type SlotWindow = { start: number; end: number };

/** Slot grid between open and close (minutes); a trailing partial slot is dropped. */
export function buildDaySlots(open: number, close: number, slotMinutes: number): SlotWindow[] {
  const slots: SlotWindow[] = [];
  for (let start = open; start + slotMinutes <= close; start += slotMinutes) {
    slots.push({ start, end: start + slotMinutes });
  }
  return slots;
}

export type TimeRange = { start: Date; end: Date };

/** Parses a Postgres tstzrange literal such as `["2026-11-02 04:30:00+00","2026-11-02 06:30:00+00")`. */
export function parseTstzRange(value: string): TimeRange | null {
  const match = /^[[(]"?([^",]+)"?,"?([^")\]]+)"?[)\]]$/.exec(value.trim());
  if (!match) return null;
  const toDate = (s: string) =>
    new Date(
      s
        .trim()
        .replace(' ', 'T')
        .replace(/([+-]\d{2})$/, '$1:00'),
    );
  const start = toDate(match[1]!);
  const end = toDate(match[2]!);
  return Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) ? null : { start, end };
}

/** Half-open `[start,end)` literal for inserting into a tstzrange column. */
export function formatTstzRange({ start, end }: TimeRange): string {
  return `[${start.toISOString()},${end.toISOString()})`;
}

export function rangesOverlap(a: TimeRange, b: TimeRange): boolean {
  return a.start < b.end && b.start < a.end;
}

/** Localized weekday name; 0 = Sunday. */
export function weekdayName(dayOfWeek: number, localeTag: string): string {
  // 2026-11-01 is a Sunday.
  return new Intl.DateTimeFormat(localeTag, { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2026, 10, 1 + dayOfWeek)),
  );
}
