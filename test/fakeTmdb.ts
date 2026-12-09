/**
 * A fake TMDb behind `fetch`, for tests: no live calls in the suite.
 *
 * Answers from `state.fixtures`, keyed `"<METHOD> <path>"` without the query, e.g.
 * `"GET /3/genre/movie/list"`. A fixture is the JSON body, a function of the URL returning a body,
 * or a `Response` to send as is. Anything else answers 404. Requests without the right bearer
 * token answer 401, as TMDb does.
 */
export const TMDB_TOKEN = 'tmdb-read-token-test-0123456789';

/** A body, a function of the URL returning one, or a Response. */
export type TmdbFixture = unknown;

export function fakeTmdb() {
  const state = {
    fixtures: new Map<string, TmdbFixture>(),
    /** Requests made, in order: `"GET /3/genre/movie/list?language=en-GB"`. */
    requests: [] as string[],
    /** How many requests reached the API. */
    calls: 0,
  };

  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', ...headers },
    });

  const fetch: typeof globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? 'GET';
    if (url.origin !== 'https://api.themoviedb.org') {
      return Promise.reject(new TypeError(`fakeTmdb: unexpected host ${url.origin}`));
    }
    state.calls += 1;
    state.requests.push(`${method} ${url.pathname}${url.search}`);
    const headers = new Headers(init?.headers);
    if (headers.get('authorization') !== `Bearer ${TMDB_TOKEN}`) {
      return Promise.resolve(json(401, { status_code: 7, status_message: 'Invalid API key' }));
    }
    const fixture = state.fixtures.get(`${method} ${url.pathname}`);
    if (fixture === undefined) {
      return Promise.resolve(json(404, { status_code: 34, status_message: 'Not found' }));
    }
    const body = typeof fixture === 'function' ? (fixture as (url: URL) => unknown)(url) : fixture;
    return Promise.resolve(body instanceof Response ? body : json(200, body));
  };

  return { fetch, state };
}

/** A TMDb 429 answer. */
export const tooManyRequests = () =>
  new Response(JSON.stringify({ status_code: 25, status_message: 'Too many requests' }), {
    status: 429,
    headers: { 'Content-Type': 'application/json', 'Retry-After': '1' },
  });
