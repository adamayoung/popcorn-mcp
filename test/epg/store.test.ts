import { describe, expect, it } from 'vitest';
import { EpgStore } from '../../src/epg/store.js';
import { isEpgError } from '../../src/epg/types.js';
import { createLogger } from '../../src/util/logger.js';
import { fakeEpg, GENERATED_AT } from '../fakeEpg.js';
import { NOW } from '../tools/harness.js';

const FULL_SYNC = [
  'GET /manifest.json',
  'GET /regions.json',
  'GET /channels.json',
  'GET /schedules/20261209.json',
  'GET /schedules/20261210.json',
];

function setup() {
  const epg = fakeEpg();
  const clock = { now: NOW };
  const lines: string[] = [];
  const store = new EpgStore({
    fetch: epg.fetch,
    logger: createLogger({ level: 'debug', sink: (line) => lines.push(line) }),
    defaultTvRegion: 'East Midlands HD',
    now: () => clock.now,
  });
  return { epg, clock, lines, store };
}

describe('EpgStore sync', () => {
  it('loads lazily on first use, then serves from memory', async () => {
    const { epg, store } = setup();
    expect(epg.state.requests).toEqual([]);
    const view = await store.view();
    expect(epg.state.requests).toEqual(FULL_SYNC);
    expect(view.asOf).toBe(GENERATED_AT);
    expect(view.dates).toEqual(['20261209', '20261210']);
    expect(view.stale).toBe(false);

    await store.view();
    expect(epg.state.requests).toHaveLength(5);
  });

  it('shares one sync between concurrent calls', async () => {
    const { epg, store } = setup();
    let open = () => {};
    epg.state.gate = new Promise((resolve) => (open = resolve));
    const calls = Promise.all([store.view(), store.view(), store.view()]);
    open();
    const [a, b, c] = await calls;
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(epg.state.requests).toEqual(FULL_SYNC);
  });

  it('checks the manifest at most every 10 minutes, with If-None-Match', async () => {
    const { epg, store, clock } = setup();
    const first = await store.view();
    clock.now += 9 * 60_000;
    await store.view();
    expect(epg.state.requests).toHaveLength(5);

    clock.now += 60_000;
    const again = await store.view();
    expect(epg.state.requests.slice(5)).toEqual(['GET /manifest.json (if-none-match)']);
    expect(again).toBe(first);
  });

  it('fetches only the files whose hash changed, with their ETag', async () => {
    const { epg, store, clock } = setup();
    await store.view();
    const day = epg.state.files.get('schedules/20261210.json') ?? '';
    epg.state.files.set('schedules/20261210.json', `${day}\n`);
    epg.state.generatedAt = '2026-12-09T21:46:07Z';
    clock.now += 10 * 60_000;
    const view = await store.view();
    expect(epg.state.requests.slice(5)).toEqual([
      'GET /manifest.json (if-none-match)',
      'GET /schedules/20261210.json (if-none-match)',
    ]);
    expect(view.asOf).toBe('2026-12-09T21:46:07Z');
  });

  it('keeps a file the host answers 304 for, even when its hash changed', async () => {
    const { epg, store, clock } = setup();
    const first = await store.view();
    epg.state.hashSalt = 'x';
    clock.now += 10 * 60_000;
    const view = await store.view();
    expect(epg.state.requests.slice(5)).toEqual([
      'GET /manifest.json (if-none-match)',
      'GET /regions.json (if-none-match)',
      'GET /channels.json (if-none-match)',
      'GET /schedules/20261209.json (if-none-match)',
      'GET /schedules/20261210.json (if-none-match)',
    ]);
    expect(view.schedule('3005')).toEqual(first.schedule('3005'));
  });

  it('drops days the manifest no longer lists and fetches new ones', async () => {
    const { epg, store, clock } = setup();
    await store.view();
    const day = epg.state.files.get('schedules/20261210.json') ?? '';
    epg.state.files.set('schedules/20261211.json', day.replace('"20261210"', '"20261211"'));
    epg.state.dates = ['20261210', '20261211'];
    clock.now += 10 * 60_000;
    const view = await store.view();
    expect(view.dates).toEqual(['20261210', '20261211']);
    expect(epg.state.requests.slice(5)).toEqual([
      'GET /manifest.json (if-none-match)',
      'GET /schedules/20261211.json',
    ]);
    // 9 December's own programmes are gone; only the overlap into the 10th file remains.
    const sid3005 = view.schedule('3005');
    expect(sid3005[0]?.start).toBeGreaterThanOrEqual(Date.parse('2026-12-09T22:00:00Z') / 1000);
  });

  it('keeps the last good data, marked stale, when a sync fails', async () => {
    const { epg, store, clock, lines } = setup();
    const first = await store.view();
    epg.state.files.set('channels.json', (epg.state.files.get('channels.json') ?? '') + ' ');
    epg.state.failing.add('channels.json');
    clock.now += 10 * 60_000;
    const view = await store.view();
    expect(view).toBe(first);
    expect(view.stale).toBe(true);
    expect(lines.some((line) => line.includes('epg sync failed'))).toBe(true);

    epg.state.failing.clear();
    clock.now += 10 * 60_000;
    expect((await store.view()).stale).toBe(false);
  });

  it('never shows half a sync', async () => {
    const { epg, store, clock } = setup();
    await store.view();
    epg.state.files.set('regions.json', (epg.state.files.get('regions.json') ?? '') + ' ');
    epg.state.files.set('schedules/20261210.json', '{"date":"20261210","channels":[]}');
    epg.state.failing.add('schedules/20261210.json');
    clock.now += 10 * 60_000;
    const view = await store.view();
    expect(view.schedule('3005').length).toBeGreaterThan(30);
    clock.now += 10 * 60_000;
    // The regions file fetched in the failed sync wasn't kept: it is fetched again.
    epg.state.failing.clear();
    await store.view();
    expect(epg.state.requests.filter((r) => r.startsWith('GET /regions.json'))).toHaveLength(3);
  });

  it('says unavailable with nothing loaded, and retries after a minute', async () => {
    const { epg, store, clock } = setup();
    epg.state.down = 'network';
    const error: unknown = await store.view().catch((e: unknown) => e);
    expect(isEpgError(error, 'unavailable')).toBe(true);
    await store.view().catch(() => undefined);
    expect(epg.state.requests).toEqual(['GET /manifest.json']);

    epg.state.down = undefined;
    clock.now += 60_000;
    expect((await store.view()).dates).toHaveLength(2);
  });

  it('treats a 304 to an unconditional manifest request as a failure, not a loop', async () => {
    let requests = 0;
    const store = new EpgStore({
      fetch: () => {
        requests += 1;
        return Promise.resolve(new Response(null, { status: 304 }));
      },
      logger: createLogger({ level: 'silent' }),
      defaultTvRegion: 'East Midlands HD',
      now: () => NOW,
    });
    const error: unknown = await store.view().catch((e: unknown) => e);
    expect(isEpgError(error, 'unavailable')).toBe(true);
    expect(requests).toBe(1);
  });

  it('rejects malformed EPG data without keeping it', async () => {
    const { epg, store } = setup();
    epg.state.files.set('regions.json', '{"regions": "nope"}');
    const error: unknown = await store.view().catch((e: unknown) => e);
    expect(isEpgError(error, 'unavailable')).toBe(true);
  });
});

describe('EpgStore slimming and indexes', () => {
  it('cleans titles, drops placeholders and keeps only lean fields', async () => {
    const { store } = setup();
    const view = await store.view();
    const all = [...view.all()];
    expect(all.length).toBeGreaterThan(300);
    for (const p of all) {
      expect(p.title).not.toMatch(/^New: /);
      expect(p.title).not.toMatch(/\.\.\.$/);
      expect(p.description?.length ?? 0).toBeLessThanOrEqual(200);
      expect(p).not.toHaveProperty('keywords');
      expect(p).not.toHaveProperty('watchProviders');
      expect(p).not.toHaveProperty('imageURL');
      expect(p.episode ?? 1).toBeGreaterThan(0);
    }
  });

  it('dedupes the programmes the day files share around midnight', async () => {
    const { store } = setup();
    const view = await store.view();
    const starts = view.schedule('3005').map((p) => p.start);
    expect(new Set(starts).size).toBe(starts.length);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });

  it('indexes by TMDb id', async () => {
    const { store } = setup();
    const view = await store.view();
    const stillwater = view.byTmdb('movie', 616651);
    expect(stillwater.map((p) => p.title)).toContain('Stillwater');
    expect(view.byTmdb('tv', 1871).every((p) => p.title === 'EastEnders')).toBe(true);
  });

  it('drops a film match on an episode, with the facts it brought', async () => {
    const { store } = setup();
    const view = await store.view();
    expect(view.byTmdb('movie', 2108)).toEqual([]);
    const breakfast = [...view.all()].filter((p) => p.title === 'Breakfast');
    expect(breakfast.length).toBeGreaterThan(0);
    for (const p of breakfast) {
      expect(p.tmdb).toBeUndefined();
      expect(p.rating).toBeUndefined();
      expect(p.certification).toBeUndefined();
      expect(p.episode).toBeGreaterThan(0);
    }
  });

  it('finds what is on air at a time, and what is next', async () => {
    const { store } = setup();
    const view = await store.view();
    const at = Date.parse('2026-12-09T21:30:00Z') / 1000;
    const { now, next } = view.onAt('3005', at);
    expect(now?.title).toBe('MasterChef: The Professionals');
    expect(next?.title).toBe('BBC News and Weather');
  });
});

describe('EpgStore.airingsFor', () => {
  it('lists upcoming TV airings of a title in the default region', async () => {
    const { store } = setup();
    const result = await store.airingsFor({ id: 616651, type: 'movie' });
    expect(result.asOf).toBe(GENERATED_AT);
    expect(result.airings[0]).toMatchObject({
      channel: 'Film4 HD',
      channelNumber: '313',
      start: '2026-12-09T21:00:00+00:00',
      end: '2026-12-09T23:40:00+00:00',
      title: 'Stillwater',
      tmdb: { id: 616651, type: 'movie' },
    });
    expect(result.stale).toBeUndefined();
  });

  it('leaves out airings that have ended and radio', async () => {
    const { store, clock } = setup();
    clock.now = Date.parse('2026-12-09T23:50:00Z');
    expect((await store.airingsFor({ id: 616651, type: 'movie' })).airings).toEqual([]);
    clock.now = Date.parse('2026-12-09T09:00:00Z');
    // Radio 1's "Charlie and Jerry" carries a movie id; it is not a TV airing.
    expect((await store.airingsFor({ id: 455411, type: 'movie' })).airings).toEqual([]);
  });

  it('throws unavailable when the EPG is down', async () => {
    const { store, epg } = setup();
    epg.state.down = 500;
    const error: unknown = await store.airingsFor({ id: 1, type: 'tv' }).catch((e: unknown) => e);
    expect(isEpgError(error, 'unavailable')).toBe(true);
  });
});
