/** The time zone every local time in results is shown in. */
export const TIME_ZONE = 'Europe/London';

const parts = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'longOffset',
});

/**
 * An instant (ms since epoch) as ISO 8601 London local time with its offset, e.g.
 * `2026-12-09T21:00:00+00:00` or `2026-06-11T21:00:00+01:00`.
 */
export function londonIso(ms: number): string {
  const p = Object.fromEntries(parts.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const offset = (p.timeZoneName ?? 'GMT').replace('GMT', '') || '+00:00';
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${offset}`;
}

/** The London calendar date of an instant as `yyyyMMdd` (the EPG's schedule file names). */
export function londonDate(ms: number): string {
  return londonIso(ms).slice(0, 10).replaceAll('-', '');
}
