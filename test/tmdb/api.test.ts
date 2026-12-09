import { describe, expect, it } from 'vitest';
import { isTmdbError } from '../../src/tmdb/errors.js';
import { TmdbApi } from '../../src/tmdb/api.js';
import { createLogger } from '../../src/util/logger.js';
import { fakeTmdb, TMDB_TOKEN, tooManyRequests } from '../fakeTmdb.js';

function setup(token = TMDB_TOKEN) {
  const tmdb = fakeTmdb();
  const lines: string[] = [];
  const waits: number[] = [];
  const api = new TmdbApi({
    fetch: tmdb.fetch,
    readToken: token,
    logger: createLogger({ level: 'debug', sink: (line) => lines.push(line) }),
    sleep: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
  });
  return { api, tmdb, lines, waits };
}

const kindOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    return isTmdbError(error) ? error.kind : 'other';
  }
};

describe('TmdbApi', () => {
  it('sends the bearer token and encodes the query, logging neither', async () => {
    const { api, tmdb, lines } = setup();
    tmdb.state.fixtures.set('GET /3/search/multi', { page: 1, results: [] });
    await api.get('3/search/multi', { query: 'Fast & Furious', page: 1, skip: undefined });
    expect(tmdb.state.requests).toEqual(['GET /3/search/multi?query=Fast+%26+Furious&page=1']);
    const log = lines.join('\n');
    expect(log).not.toContain(TMDB_TOKEN);
    expect(log).not.toContain('Furious');
  });

  it('maps 401 and 404, never echoing the token', async () => {
    const { api } = setup('wrong-token');
    const error = await api.get('3/movie/1').catch((e: unknown) => e);
    expect(isTmdbError(error, 'auth')).toBe(true);
    expect(String(error)).not.toContain('wrong-token');
    const ok = setup();
    expect(await kindOf(ok.api.get('3/movie/1'))).toBe('not_found');
  });

  it('retries a 429 once after Retry-After, capped', async () => {
    const { api, tmdb, waits } = setup();
    let n = 0;
    tmdb.state.fixtures.set('GET /3/trending/all/day', () =>
      ++n === 1 ? tooManyRequests() : { page: 1, results: [] },
    );
    expect(await api.get('3/trending/all/day')).toEqual({ page: 1, results: [] });
    expect(waits).toEqual([1000]);
    tmdb.state.fixtures.set('GET /3/trending/tv/day', tooManyRequests);
    expect(await kindOf(api.get('3/trending/tv/day'))).toBe('rate_limited');
    expect(tmdb.state.calls).toBe(4);
  });

  it('refuses paths that leave the API or carry a query', async () => {
    const { api, tmdb } = setup();
    expect(await kindOf(api.get('https://evil.example/3/movie/1'))).toBe('invalid');
    expect(await kindOf(api.get('3/movie/1?api_key=x'))).toBe('invalid');
    expect(tmdb.state.calls).toBe(0);
  });

  it('is an upstream failure when TMDb is unreachable or 5xx', async () => {
    const { api, tmdb } = setup();
    tmdb.state.fixtures.set('GET /3/movie/2', () => new Response('oops', { status: 503 }));
    expect(await kindOf(api.get('3/movie/2'))).toBe('upstream');
    const down = new TmdbApi({
      fetch: () => Promise.reject(new TypeError('network')),
      readToken: TMDB_TOKEN,
      logger: createLogger({ level: 'silent' }),
    });
    expect(await kindOf(down.get('3/movie/2'))).toBe('upstream');
  });
});
