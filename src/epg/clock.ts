import { londonDate, londonIso } from '../time.js';

/** London's UTC offset at an instant, in ms (0 in winter, 3,600,000 in summer). */
function offsetAt(ms: number): number {
  const match = /([+-])(\d{2}):(\d{2})$/.exec(londonIso(ms));
  if (match === null) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return (match[1] === '-' ? -1 : 1) * minutes * 60_000;
}

/** A London wall-clock time as ms since epoch (DST-safe: re-checks the offset at the answer). */
export function londonTime(year: number, month: number, day: number, hour = 0, minute = 0): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const first = wall - offsetAt(wall);
  return wall - offsetAt(first);
}

/** `yyyyMMdd` -> [year, month, day]. */
function dateParts(date: string): [number, number, number] {
  return [Number(date.slice(0, 4)), Number(date.slice(4, 6)), Number(date.slice(6, 8))];
}

/** London midnight at the start of a `yyyyMMdd` day, in ms. */
export function londonMidnight(date: string): number {
  return londonTime(...dateParts(date));
}

/** The `yyyyMMdd` London day after `date`. */
export function nextDate(date: string): string {
  return londonDate(londonMidnight(date) + 36 * 3_600_000);
}

/** `yyyyMMdd` -> `yyyy-MM-dd`. */
export function isoDate(date: string): string {
  return `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
}

/**
 * A time the model asked for: "now", a London clock time today ("21:00", "9pm", "9:30 pm"), or
 * an ISO 8601 date-time (London time when it has no offset). Returns ms since epoch, or
 * undefined when the text isn't a time.
 */
export function parseWhen(text: string, now: number): number | undefined {
  const value = text.trim().toLowerCase();
  if (value === '' || value === 'now') return now;
  const clock = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(value);
  if (clock !== null) {
    let hour = Number(clock[1]);
    const minute = Number(clock[2] ?? '0');
    const half = clock[3];
    if (clock[2] === undefined && half === undefined) return undefined;
    if (half !== undefined) {
      if (hour < 1 || hour > 12) return undefined;
      hour = (hour % 12) + (half === 'pm' ? 12 : 0);
    }
    if (hour > 23 || minute > 59) return undefined;
    return londonTime(...dateParts(londonDate(now)), hour, minute);
  }
  const local = /^(\d{4})-(\d{2})-(\d{2})(?:[t ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(
    value,
  );
  if (local !== null) {
    const [, y, mo, d, h, mi] = local;
    return londonTime(Number(y), Number(mo), Number(d), Number(h ?? '0'), Number(mi ?? '0'));
  }
  if (/^\d{4}-\d{2}-\d{2}t\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:z|[+-]\d{2}:\d{2})$/.test(value)) {
    const ms = Date.parse(value.toUpperCase());
    return Number.isNaN(ms) ? undefined : ms;
  }
  return undefined;
}

/**
 * A day the model asked for: "today", "tomorrow", a weekday name (the next one, today included),
 * or `yyyy-MM-dd`. Returns `yyyyMMdd`, or undefined.
 */
export function parseDay(text: string, now: number): string | undefined {
  const value = text.trim().toLowerCase();
  const today = londonDate(now);
  if (value === '' || value === 'today' || value === 'tonight') return today;
  if (value === 'tomorrow') return nextDate(today);
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const wanted = days.indexOf(value);
  if (wanted >= 0) {
    let date = today;
    for (let i = 0; i < 7; i += 1) {
      if (new Date(londonMidnight(date) + 12 * 3_600_000).getUTCDay() === wanted) return date;
      date = nextDate(date);
    }
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return iso === null ? undefined : `${iso[1]}${iso[2]}${iso[3]}`;
}
