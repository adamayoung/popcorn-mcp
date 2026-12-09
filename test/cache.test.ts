import { describe, expect, it } from 'vitest';
import { LIFETIMES, TtlCache } from '../src/cache.js';

describe('TtlCache', () => {
  it('serves within the lifetime, reloads after, and shares in-flight loads', async () => {
    const clock = { now: 0 };
    const cache = new TtlCache({ now: () => clock.now });
    let loads = 0;
    const load = () => Promise.resolve(++loads);
    const [a, b] = await Promise.all([cache.get('list', 'k', load), cache.get('list', 'k', load)]);
    expect([a.value, b.value, loads]).toEqual([1, 1, 1]);
    clock.now += LIFETIMES.list - 1;
    expect((await cache.get('list', 'k', load)).fromCache).toBe(true);
    clock.now += 1;
    expect((await cache.get('list', 'k', load)).value).toBe(2);
  });

  it('does not cache failures and evicts the oldest entry', async () => {
    const cache = new TtlCache({ maxEntries: 2 });
    await expect(cache.get('list', 'x', () => Promise.reject(new Error('no')))).rejects.toThrow();
    expect((await cache.get('list', 'x', () => Promise.resolve(1))).fromCache).toBe(false);
    await cache.get('list', 'y', () => Promise.resolve(2));
    await cache.get('list', 'z', () => Promise.resolve(3));
    expect((await cache.get('list', 'x', () => Promise.resolve(9))).value).toBe(9);
  });
});
