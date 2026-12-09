import { z } from 'zod';
import { TMDB_API_URL, TMDB_WEB_URL } from '../tmdb/urls.js';
import type { Logger } from '../util/logger.js';

const TIMEOUT_MS = 15_000;

/** Where the user approves a request token on TMDb's website. */
export const TMDB_APPROVE_URL = new URL('auth/access', TMDB_WEB_URL).href;

const RequestTokenAnswer = z.object({ request_token: z.string().min(1).max(4096) });
const AccessTokenAnswer = z.object({
  account_id: z.string().regex(/^[0-9a-fA-F]{24}$/),
  access_token: z.string().min(1),
});

/**
 * Why a TMDb v4 sign-in step failed: `denied` (TMDb answered no: not approved, expired or used)
 * or `upstream` (TMDb unreachable, throttled or broken). Never TMDb's own message.
 */
export class TmdbAuthError extends Error {
  constructor(
    readonly kind: 'denied' | 'upstream',
    message: string,
  ) {
    super(message);
    this.name = 'TmdbAuthError';
  }
}

export interface TmdbV4AuthOptions {
  fetch: typeof fetch;
  /** The server's TMDb API Read Access Token. Never logged, never in a message. */
  readToken: string;
  logger: Logger;
}

/**
 * TMDb's v4 user approval, the only non-GET calls this server makes. The server's read token asks
 * for a request token, the user approves it on themoviedb.org, and exchanging it says which TMDb
 * account approved. The user access token that comes back is dropped: tools only use the server's
 * read token.
 */
export class TmdbV4Auth {
  readonly #fetch: typeof fetch;
  readonly #token: string;
  readonly #logger: Logger;

  constructor(options: TmdbV4AuthOptions) {
    this.#fetch = options.fetch;
    this.#token = options.readToken;
    this.#logger = options.logger;
  }

  /** A fresh request token that sends the user to `redirectTo` once approved. */
  async requestToken(redirectTo: string): Promise<string> {
    const body = await this.#post('4/auth/request_token', { redirect_to: redirectTo });
    const parsed = RequestTokenAnswer.safeParse(body);
    if (!parsed.success) throw new TmdbAuthError('upstream', 'Unexpected answer from TMDb');
    return parsed.data.request_token;
  }

  /** The TMDb v4 account id that approved `requestToken`, in lower case. */
  async approvedAccount(requestToken: string): Promise<string> {
    const body = await this.#post('4/auth/access_token', { request_token: requestToken });
    const parsed = AccessTokenAnswer.safeParse(body);
    if (!parsed.success) throw new TmdbAuthError('upstream', 'Unexpected answer from TMDb');
    return parsed.data.account_id.toLowerCase();
  }

  async #post(path: string, payload: object): Promise<unknown> {
    const url = new URL(path, TMDB_API_URL);
    let res: Response;
    try {
      res = await this.#fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.#token}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      this.#logger.warn('tmdb unreachable', { path: url.pathname, error });
      throw new TmdbAuthError('upstream', 'Could not reach TMDb');
    }
    this.#logger.debug('tmdb call', { path: url.pathname, status: res.status });
    // 429 and 5xx are TMDb's problem; any other 4xx means the token wasn't approved (or the
    // read token is wrong, which /healthz-level monitoring shows through every tool too).
    if (res.status === 429 || res.status >= 500) {
      throw new TmdbAuthError('upstream', 'TMDb is not answering');
    }
    if (!res.ok) throw new TmdbAuthError('denied', 'TMDb did not approve the sign-in');
    try {
      return await res.json();
    } catch {
      throw new TmdbAuthError('upstream', 'Unexpected answer from TMDb');
    }
  }

  toJSON(): string {
    return '[TmdbV4Auth]';
  }
}
