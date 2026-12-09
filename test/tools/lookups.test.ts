import { describe, expect, it } from 'vitest';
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
