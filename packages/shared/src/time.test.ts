import { describe, expect, it } from 'vitest';
import {
  addDays,
  buildDaySlots,
  formatTstzRange,
  minutesToTime,
  parseTstzRange,
  rangesOverlap,
  timeToMinutes,
  toLocalDateTime,
  weekdayName,
  zonedTimeToUtc,
} from './time';

const IST = 'Asia/Kolkata';

describe('tstzrange helpers', () => {
  it('parses PostgREST output and round-trips', () => {
    const range = parseTstzRange('["2026-11-02 04:30:00+00","2026-11-02 06:30:00+00")');
    expect(range?.start.toISOString()).toBe('2026-11-02T04:30:00.000Z');
    expect(range?.end.toISOString()).toBe('2026-11-02T06:30:00.000Z');
    expect(formatTstzRange(range!)).toBe('[2026-11-02T04:30:00.000Z,2026-11-02T06:30:00.000Z)');
    expect(
      parseTstzRange('[2026-11-02 10:00:00+05:30,2026-11-02 12:00:00+05:30)')?.start.toISOString(),
    ).toBe('2026-11-02T04:30:00.000Z');
  });

  it('rejects garbage', () => {
    expect(parseTstzRange('empty')).toBeNull();
    expect(parseTstzRange('[nope,never)')).toBeNull();
  });

  it('treats half-open ranges that touch as not overlapping', () => {
    const a = { start: new Date('2026-11-02T04:30:00Z'), end: new Date('2026-11-02T05:30:00Z') };
    const b = { start: new Date('2026-11-02T05:30:00Z'), end: new Date('2026-11-02T06:30:00Z') };
    expect(rangesOverlap(a, b)).toBe(false);
    expect(rangesOverlap(a, { ...b, start: new Date('2026-11-02T05:00:00Z') })).toBe(true);
  });
});

describe('weekdayName', () => {
  it('names days in English and Hindi', () => {
    expect(weekdayName(0, 'en-IN')).toBe('Sunday');
    expect(weekdayName(1, 'hi-IN')).toBe('सोमवार');
  });
});

describe('timeToMinutes / minutesToTime', () => {
  it('parses HH:MM and HH:MM:SS', () => {
    expect(timeToMinutes('06:00')).toBe(360);
    expect(timeToMinutes('17:30:00')).toBe(1050);
    expect(timeToMinutes('24:00')).toBe(1440);
  });

  it.each(['6:00', '25:00', '24:01', '12:60', 'noon'])('rejects %s', (input) => {
    expect(() => timeToMinutes(input)).toThrow(RangeError);
  });

  it('formats minutes', () => {
    expect(minutesToTime(360)).toBe('06:00');
    expect(minutesToTime(1320)).toBe('22:00');
  });
});

describe('timezones', () => {
  it('converts IST wall-clock time to UTC', () => {
    expect(zonedTimeToUtc('2026-11-02', '17:00', IST).toISOString()).toBe(
      '2026-11-02T11:30:00.000Z',
    );
    expect(zonedTimeToUtc('2026-11-02', '00:30', IST).toISOString()).toBe(
      '2026-11-01T19:00:00.000Z',
    );
  });

  it('reads local date, weekday and minutes', () => {
    expect(toLocalDateTime(new Date('2026-11-01T19:00:00Z'), IST)).toEqual({
      date: '2026-11-02',
      dayOfWeek: 1,
      minutes: 30,
    });
  });

  it('round-trips through a DST zone', () => {
    const instant = zonedTimeToUtc('2026-03-29', '12:00', 'Europe/London');
    expect(toLocalDateTime(instant, 'Europe/London')).toMatchObject({ minutes: 720 });
  });
});

describe('addDays', () => {
  it('crosses month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('buildDaySlots', () => {
  it('builds a 60-minute grid from 06:00 to 22:00', () => {
    const slots = buildDaySlots(360, 1320, 60);
    expect(slots).toHaveLength(16);
    expect(slots[0]).toEqual({ start: 360, end: 420 });
    expect(slots.at(-1)).toEqual({ start: 1260, end: 1320 });
  });

  it('drops a trailing partial slot', () => {
    expect(buildDaySlots(360, 450, 60)).toEqual([{ start: 360, end: 420 }]);
  });
});
