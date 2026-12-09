import type { CallerClient } from '../audit/audit.js';
import type { PopcornSession } from '../auth/session.js';
import type { TtlCache } from '../cache.js';
import type { EpgSource } from '../epg/types.js';
import type { TmdbApi } from '../tmdb/api.js';
import type { Logger } from '../util/logger.js';

/** Per-call defaults, overridable by each tool's own inputs. */
export interface Defaults {
  /** ISO 3166-1 country for watch providers, e.g. GB. */
  readonly region: string;
  /** TMDb language, e.g. en-GB. */
  readonly language: string;
  /** Sky region name for live TV, e.g. "East Midlands HD". */
  readonly tvRegion: string;
}

/**
 * Everything a tool handler needs about the current request. A new context (and MCP server) is
 * built for every HTTP request; the TMDb client, cache and EPG store are shared and hold no
 * per-user data.
 */
export interface ToolContext {
  /** Which TMDb account signed in. Never log it. */
  readonly session: PopcornSession;
  /** TMDb v3, read-only, with the server's read token. */
  readonly tmdb: TmdbApi;
  /** Shared cache of TMDb answers; use `cached()` from tools/shared.ts. */
  readonly cache: TtlCache;
  /** Popcorn EPG (Sky TV guide). Live-TV tools may narrow this to the full store. */
  readonly epg: EpgSource;
  readonly defaults: Defaults;
  /** Clock (ms since epoch), injectable for tests. */
  readonly now: () => number;
  /** Request-scoped logger (already tagged with a request id). */
  readonly logger: Logger;
  /** Which OAuth client is calling, for the audit log. */
  readonly client?: CallerClient;
}
