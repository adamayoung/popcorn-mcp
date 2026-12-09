import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/**
 * A fake Popcorn EPG behind `fetch`, for tests: serves `test/fixtures/epg/` (real files cut down
 * to a few channels), builds the manifest from whatever `state.files` holds, and honours
 * If-None-Match with ETags, like the real host.
 */
export const EPG_ORIGIN = 'https://epg.adam-young.co.uk';
export const FIXTURE_DATES = ['20261209', '20261210'];
export const GENERATED_AT = '2026-12-09T09:46:07Z';

const read = (path: string) =>
  readFileSync(new URL(`./fixtures/epg/${path}`, import.meta.url), 'utf8');

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

export function fakeEpg() {
  const files = new Map<string, string>([
    ['regions.json', read('regions.json')],
    ['channels.json', read('channels.json')],
    ...FIXTURE_DATES.map((d): [string, string] => [
      `schedules/${d}.json`,
      read(`schedules/${d}.json`),
    ]),
  ]);
  const state = {
    /** Path (no leading slash) -> body. Change a body to publish a new version. */
    files,
    /** Days the manifest lists. */
    dates: [...FIXTURE_DATES],
    generatedAt: GENERATED_AT,
    /** Added to every manifest hash: a hash change with the body (and ETag) unchanged. */
    hashSalt: '',
    /** Requests, e.g. `"GET /manifest.json"` or `"GET /channels.json (if-none-match)"`. */
    requests: [] as string[],
    /** When set, every request fails this way. */
    down: undefined as 'network' | 500 | undefined,
    /** Paths that answer 500. */
    failing: new Set<string>(),
    /** Delay every answer until this resolves (for concurrency tests). */
    gate: undefined as Promise<void> | undefined,
  };

  const manifest = () =>
    JSON.stringify({
      dates: state.dates,
      files: [...state.files.entries()]
        .filter(
          ([path]) => !path.startsWith('schedules/') || state.dates.includes(path.slice(10, 18)),
        )
        .map(([path, body]) => ({ path, hash: sha256(body + state.hashSalt), bytes: body.length })),
      generatedAt: state.generatedAt,
    });

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== EPG_ORIGIN) throw new TypeError(`fakeEpg: unexpected host ${url.origin}`);
    const headers = new Headers(init?.headers);
    const ifNoneMatch = headers.get('if-none-match');
    state.requests.push(`GET ${url.pathname}${ifNoneMatch === null ? '' : ' (if-none-match)'}`);
    if (state.gate !== undefined) await state.gate;
    if (state.down === 'network') throw new TypeError('fetch failed');
    const path = url.pathname.slice(1);
    if (state.down === 500 || state.failing.has(path)) return new Response('', { status: 500 });
    const body = path === 'manifest.json' ? manifest() : state.files.get(path);
    if (body === undefined) return new Response('', { status: 404 });
    const etag = `"${sha256(body).slice(0, 32)}"`;
    if (ifNoneMatch === etag) return new Response(null, { status: 304, headers: { ETag: etag } });
    return new Response(body, {
      status: 200,
      headers: { 'Content-Type': 'application/json', ETag: etag },
    });
  };

  return { fetch, state };
}
