import { LOCALE_TAGS, type Locale } from '@arena/shared';

export function formatTime(instant: Date, locale: Locale, timeZone: string): string {
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);
}

export function formatDate(instant: Date, locale: Locale, timeZone: string): string {
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(instant);
}

/** "Mon, 2 Nov" for a calendar date string (YYYY-MM-DD), independent of the server timezone. */
export function formatDayLabel(date: string, locale: Locale): string {
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${date}T12:00:00Z`));
}

/** "HH:MM:SS" from Postgres -> "HH:MM" for display and <input type="time">. */
export const hhmm = (time: string) => time.slice(0, 5);
