import { describe, expect, it } from 'vitest';
import { londonDate, londonIso } from '../src/time.js';

describe('London time', () => {
  it('formats GMT and BST with their offsets', () => {
    expect(londonIso(Date.parse('2026-12-09T21:00:00Z'))).toBe('2026-12-09T21:00:00+00:00');
    expect(londonIso(Date.parse('2026-06-11T20:00:00Z'))).toBe('2026-06-11T21:00:00+01:00');
  });

  it('dates by the London calendar', () => {
    expect(londonDate(Date.parse('2026-06-11T23:30:00Z'))).toBe('20260612');
    expect(londonDate(Date.parse('2026-12-09T23:30:00Z'))).toBe('20261209');
  });
});
