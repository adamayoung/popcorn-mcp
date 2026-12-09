import { fixture } from '../fixtures/index.js';
import { fakeTmdb, TMDB_TOKEN } from '../fakeTmdb.js';

const REQUEST = fixture('tmdb/v4-request-token') as { request_token: string };
const ACCESS = fixture('tmdb/v4-access-token') as { account_id: string; access_token: string };

/** The request token and user access token TMDb hands out in these tests. Secrets: never logged. */
export const REQUEST_TOKEN = REQUEST.request_token;
export const USER_ACCESS_TOKEN = ACCESS.access_token;
/** The TMDb v4 account that approves sign-ins unless a test changes it. */
export const ACCOUNT_ID = ACCESS.account_id;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/**
 * A fake TMDb with v4 user approval in front of the v3 fake. `approve()` stands in for the user
 * pressing Approve on themoviedb.org; until then, exchanging the request token fails as TMDb does.
 */
export function fakeTmdbAuth() {
  const tmdb = fakeTmdb();
  const state = {
    /** Bodies of the v4 auth calls, in order. */
    bodies: [] as { path: string; body: unknown }[],
    approved: false,
    accountId: ACCOUNT_ID,
    /** Set to make the v4 calls fail as if TMDb were down. */
    down: false,
  };

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!url.pathname.startsWith('/4/auth/')) return tmdb.fetch(input, init);
    tmdb.state.requests.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    if (state.down) throw new TypeError('fetch failed');
    const headers = new Headers(init?.headers);
    if (headers.get('authorization') !== `Bearer ${TMDB_TOKEN}`) {
      return json(401, { status_code: 7, status_message: 'Invalid API key', success: false });
    }
    const body: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
    state.bodies.push({ path: url.pathname, body });
    if (init?.method === 'POST' && url.pathname === '/4/auth/request_token') {
      return json(200, REQUEST);
    }
    if (init?.method === 'POST' && url.pathname === '/4/auth/access_token') {
      const token = (body as { request_token?: unknown }).request_token;
      if (token !== REQUEST_TOKEN || !state.approved) {
        return json(401, {
          status_code: 36,
          status_message: "This token hasn't been granted access by the user.",
          success: false,
        });
      }
      return json(200, { ...ACCESS, account_id: state.accountId });
    }
    return json(404, { status_code: 34, status_message: 'Not found', success: false });
  };

  return {
    fetch,
    state,
    tmdb,
    approve: () => {
      state.approved = true;
    },
  };
}
