import type { z } from 'zod';
import type { Logger } from '../util/logger.js';
import { TmdbError } from './errors.js';
import { TMDB_API_URL } from './urls.js';

const TIMEOUT_MS = 15_000;
/** Longest we wait for TMDb's `Retry-After` before the single retry of a 429. */
const MAX_RETRY_WAIT_MS = 2_000;

export type Query = Record<string, string | number | boolean | undefined>;

export interface TmdbApiOptions {
  fetch: typeof fetch;
  /** The server's TMDb API Read Access Token. Never logged, never in a message. */
  readToken: string;
  logger: Logger;
  /** Injectable for tests; waits before the 429 retry. */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * TMDb's v3 API, read-only, with the server's read token as a bearer. GETs only; a 429 is
 * retried once after TMDb's `Retry-After` (capped at 2 s).
 */
export class TmdbApi {
  readonly #fetch: typeof fetch;
  readonly #token: string;
  readonly #logger: Logger;
  readonly #sleep: (ms: number) => Promise<void>;

  constructor(options: TmdbApiOptions) {
    this.#fetch = options.fetch;
    this.#token = options.readToken;
    this.#logger = options.logger;
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /**
   * GET a v3 resource, e.g. `get('3/movie/550', { append_to_response: 'credits' })`. `path` is
   * built from validated ids; user text only ever goes in `query`, which URLSearchParams encodes.
   */
  async get(path: string, query: Query = {}): Promise<unknown> {
    const url = new URL(path, TMDB_API_URL);
    if (!url.href.startsWith(TMDB_API_URL) || url.search !== '') {
      throw new TmdbError('invalid', 'Bad TMDb path');
    }
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const first = await this.#send(url);
    if (first.status !== 429) return this.#read(first, url);
    const wait = retryAfterMs(first.headers.get('retry-after'));
    this.#logger.warn('tmdb rate limited; retrying once', { path: url.pathname, waitMs: wait });
    await this.#sleep(wait);
    return this.#read(await this.#send(url), url);
  }

  async #send(url: URL): Promise<Response> {
    try {
      return await this.#fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.#token}`, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      this.#logger.warn('tmdb unreachable', { path: url.pathname, error });
      throw new TmdbError('upstream', 'Could not reach TMDb');
    }
  }

  async #read(res: Response, url: URL): Promise<unknown> {
    // Path only: the query can hold the user's search text.
    this.#logger.debug('tmdb call', { path: url.pathname, status: res.status });
    if (res.ok) {
      try {
        return await res.json();
      } catch {
        throw new TmdbError('upstream', 'Unexpected answer from TMDb');
      }
    }
    switch (res.status) {
      case 401:
        this.#logger.error('tmdb refused the read token', { path: url.pathname });
        throw new TmdbError('auth', 'TMDb refused the server token');
      case 404:
        throw new TmdbError('not_found', 'TMDb has no such item');
      case 429:
        throw new TmdbError('rate_limited', 'TMDb rate limit');
      default:
        this.#logger.warn('tmdb call failed', { path: url.pathname, status: res.status });
        if (res.status >= 400 && res.status < 500) {
          throw new TmdbError('invalid', 'TMDb refused the request');
        }
        throw new TmdbError('upstream', 'TMDb could not answer');
    }
  }

  toJSON(): string {
    return '[TmdbApi]';
  }
}

function retryAfterMs(header: string | null): number {
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds <= 0) return 1_000;
  return Math.min(seconds * 1000, MAX_RETRY_WAIT_MS);
}

/** A TMDb id, checked before it goes into a URL path. */
export function id(value: number): string {
  if (!Number.isSafeInteger(value) || value <= 0) throw new TmdbError('invalid', 'Bad id');
  return String(value);
}

/** Validate a TMDb answer; a shape we do not expect is an upstream failure. */
export function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new TmdbError('upstream', 'Unexpected answer from TMDb');
  return parsed.data;
}
