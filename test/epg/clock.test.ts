import { describe, expect, it } from 'vitest';
import { londonMidnight, nextDate, parseDay, parseWhen } from '../../src/epg/clock.js';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const SUMMER = Date.parse('2026-06-10T12:00:00Z');

describe('parseWhen', () => {
  it.each([
    ['now', NOW],
    ['', NOW],
    ['21:00', Date.parse('2026-12-09T21:00:00Z')],
    ['9pm', Date.parse('2026-12-09T21:00:00Z')],
    ['9:30 pm', Date.parse('2026-12-09T21:30:00Z')],
    ['12am', Date.parse('2026-12-09T00:00:00Z')],
    ['2026-12-10T20:00', Date.parse('2026-12-10T20:00:00Z')],
    ['2026-12-10', Date.parse('2026-12-10T00:00:00Z')],
    ['2026-12-10T20:00:00Z', Date.parse('2026-12-10T20:00:00Z')],
    ['2026-12-10T20:00:00+01:00', Date.parse('2026-12-10T19:00:00Z')],
  ])('%s', (text, expected) => {
    expect(parseWhen(text, NOW)).toBe(expected);
  });

  it('reads clock times as London summer time', () => {
    expect(parseWhen('21:00', SUMMER)).toBe(Date.parse('2026-06-10T20:00:00Z'));
  });

  it.each(['9', '25:00', '13pm', 'soon', '21:60'])('rejects %s', (text) => {
    expect(parseWhen(text, NOW)).toBeUndefined();
  });
});

describe('parseDay', () => {
  it.each([
    ['today', '20261209'],
    ['tonight', '20261209'],
    ['tomorrow', '20261210'],
    ['Wednesday', '20261209'],
    ['friday', '20261211'],
    ['2026-12-12', '20261212'],
  ])('%s', (text, expected) => {
    expect(parseDay(text, NOW)).toBe(expected);
  });

  it('rejects other text', () => {
    expect(parseDay('next week', NOW)).toBeUndefined();
  });
});

describe('London days', () => {
  it('finds midnight across DST changes', () => {
    expect(londonMidnight('20260329')).toBe(Date.parse('2026-03-29T00:00:00Z'));
    expect(londonMidnight('20260330')).toBe(Date.parse('2026-03-29T23:00:00Z'));
    expect(londonMidnight('20261025')).toBe(Date.parse('2026-10-24T23:00:00Z'));
    expect(londonMidnight('20261026')).toBe(Date.parse('2026-10-26T00:00:00Z'));
    expect(nextDate('20261231')).toBe('20270101');
  });
});
