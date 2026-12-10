import { describe, expect, it } from 'vitest';
import { JUSTWATCH_ATTRIBUTION } from '../../src/tmdb/urls.js';
import { fixture } from '../fixtures/index.js';
import { tooManyRequests } from '../fakeTmdb.js';
import { audits, connect, expectNoSecrets, textOf } from './harness.js';

describe('list_genres', () => {
  it('lists movie genres and serves a repeat from cache', async () => {
    const { call, tmdb, lines } = await connect();
    tmdb.state.fixtures.set('GET /3/genre/movie/list', fixture('tmdb/genre-movie-list'));
    const first = await call('list_genres', { type: 'movie' });
    expect(first.isError).toBeFalsy();
    expect(first.structuredContent).toMatchObject({
      type: 'movie',
      genres: expect.arrayContaining([{ id: 878, name: 'Science Fiction' }]) as unknown,
    });
    expect(tmdb.state.requests).toEqual(['GET /3/genre/movie/list?language=en-GB']);

    await call('list_genres', { type: 'movie' });
    expect(tmdb.state.calls).toBe(1);
    expect(audits(lines).map((a) => (a.details as Record<string, unknown>).tmdbCalls)).toEqual([
      1, 0,
    ]);
    expectNoSecrets([...lines, JSON.stringify(first)]);
  });

  it('passes the language through and caches per language', async () => {
    const { call, tmdb } = await connect();
    tmdb.state.fixtures.set('GET /3/genre/tv/list', fixture('tmdb/genre-tv-list'));
    await call('list_genres', { type: 'tv', language: 'fr-FR' });
    await call('list_genres', { type: 'tv' });
    expect(tmdb.state.requests).toEqual([
      'GET /3/genre/tv/list?language=fr-FR',
      'GET /3/genre/tv/list?language=en-GB',
    ]);
  });

  it('retries a 429 once, then reports the rate limit', async () => {
    const { call, tmdb } = await connect();
    tmdb.state.fixtures.set('GET /3/genre/movie/list', tooManyRequests);
    const result = await call('list_genres', { type: 'movie' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/rate limiting/);
    expect(tmdb.state.calls).toBe(2);
  });

  it('rejects an unknown type before calling TMDb', async () => {
    const { call, tmdb } = await connect();
    const result = await call('list_genres', { type: 'person' });
    expect(result.isError).toBe(true);
    expect(tmdb.state.calls).toBe(0);
  });
});

describe('list_providers', () => {
  it('lists movie and TV services in a region, merged, in display order', async () => {
    const { call, tmdb, lines } = await connect();
    tmdb.state.fixtures.set(
      'GET /3/watch/providers/movie',
      fixture('tmdb/watch-providers-movie-gb'),
    );
    tmdb.state.fixtures.set('GET /3/watch/providers/tv', fixture('tmdb/watch-providers-tv-gb'));
    const result = await call('list_providers', { limit: 200 });
    expect(result.isError).toBeFalsy();
    expect([...tmdb.state.requests].sort()).toEqual([
      'GET /3/watch/providers/movie?watch_region=GB',
      'GET /3/watch/providers/tv?watch_region=GB',
    ]);
    const data = result.structuredContent as {
      region: string;
      type: string;
      providers: { id: number; name: string }[];
      attribution: string;
    };
    expect(data).toMatchObject({ region: 'GB', type: 'both', attribution: JUSTWATCH_ATTRIBUTION });
    expect(data.providers.slice(0, 4)).toEqual([
      { id: 8, name: 'Netflix' },
      { id: 337, name: 'Disney Plus' },
      { id: 9, name: 'Amazon Prime Video' },
      { id: 223, name: 'Hayu' },
    ]);
    const ids = data.providers.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(224); // movie only: BFI Player
    expect(ids).toContain(137); // TV only: UKTV Play
    expect(data.providers.find((p) => p.id === 1853)?.name).toBe('Paramount Plus Apple TV Channel');

    await call('list_providers', {});
    expect(tmdb.state.calls).toBe(2);
    expect(audits(lines).map((a) => (a.details as Record<string, unknown>).tmdbCalls)).toEqual([
      2, 0,
    ]);
    expectNoSecrets([...lines, JSON.stringify(result)]);
  });

  it('lists one type for another region', async () => {
    const { call, tmdb } = await connect();
    tmdb.state.fixtures.set('GET /3/watch/providers/tv', fixture('tmdb/watch-providers-tv-gb'));
    const result = await call('list_providers', { type: 'tv', region: 'us' });
    expect(tmdb.state.requests).toEqual(['GET /3/watch/providers/tv?watch_region=US']);
    expect(result.structuredContent).toMatchObject({ region: 'US', type: 'tv' });
  });

  it('pages the list and filters by name', async () => {
    const { call, tmdb } = await connect();
    tmdb.state.fixtures.set(
      'GET /3/watch/providers/movie',
      fixture('tmdb/watch-providers-movie-gb'),
    );
    tmdb.state.fixtures.set('GET /3/watch/providers/tv', fixture('tmdb/watch-providers-tv-gb'));
    type Page = {
      providers: { id: number; name: string }[];
      page: number;
      totalPages: number;
      total: number;
    };
    const first = (await call('list_providers', {})).structuredContent as Page;
    expect(first.providers).toHaveLength(30);
    expect(first).toMatchObject({ page: 1 });
    expect(first.total).toBeGreaterThan(30);
    const second = (await call('list_providers', { page: 2, limit: 10 })).structuredContent as Page;
    expect(second.providers).toHaveLength(10);
    expect(second.providers[0]).toEqual(first.providers[10]);
    const paramount = (await call('list_providers', { query: 'paramount' }))
      .structuredContent as Page;
    expect(paramount.providers.length).toBeGreaterThan(0);
    expect(paramount.providers.every((p) => /paramount/i.test(p.name))).toBe(true);
    expect(paramount.total).toBe(paramount.providers.length);
    expect(tmdb.state.calls).toBe(2);
  });
});
