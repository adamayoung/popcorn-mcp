/** What kind of TMDb data an entry holds; each kind has its own lifetime. */
export type CacheKind =
  | 'lookup' // genres, provider lists, configuration: change rarely
  | 'details' // a movie, show or person, with credits and providers
  | 'list' // trending, discover, recommendations
  | 'search';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Lifetimes in ms. */
export const LIFETIMES: Record<CacheKind, number> = {
  lookup: 24 * HOUR,
  details: 6 * HOUR,
  list: 1 * HOUR,
  search: 15 * MINUTE,
};

export interface Cached<T> {
  value: T;
  /** When the value was fetched (ms since epoch). */
  asOf: number;
  /** True when no upstream call was made for this answer. */
  fromCache: boolean;
}

interface Entry {
  value: unknown;
  at: number;
}

/**
 * In-memory cache of TMDb answers, shared by every caller (the data is public; no tokens or
 * account data go in). Concurrent requests for the same entry share one upstream call. Bounded,
 * oldest entry evicted first.
 */
export class TtlCache {
  readonly #entries = new Map<string, Entry>();
  readonly #inFlight = new Map<string, Promise<unknown>>();
  readonly #now: () => number;
  readonly #maxEntries: number;

  constructor(options: { now?: () => number; maxEntries?: number } = {}) {
    this.#now = options.now ?? Date.now;
    this.#maxEntries = options.maxEntries ?? 2000;
  }

  async get<T>(kind: CacheKind, key: string, load: () => Promise<T>): Promise<Cached<T>> {
    const fullKey = `${kind}|${key}`;
    const entry = this.#entries.get(fullKey);
    if (entry !== undefined && this.#now() - entry.at < LIFETIMES[kind]) {
      return { value: entry.value as T, asOf: entry.at, fromCache: true };
    }
    let pending = this.#inFlight.get(fullKey) as Promise<T> | undefined;
    if (pending === undefined) {
      pending = load();
      this.#inFlight.set(fullKey, pending);
      const clear = () => this.#inFlight.delete(fullKey);
      pending.then(clear, clear);
    }
    const value = await pending;
    const at = this.#now();
    this.#set(fullKey, { value, at });
    return { value, asOf: at, fromCache: false };
  }

  #set(fullKey: string, entry: Entry): void {
    this.#entries.delete(fullKey);
    if (this.#entries.size >= this.#maxEntries) {
      const oldest = this.#entries.keys().next();
      if (oldest.done !== true) this.#entries.delete(oldest.value);
    }
    this.#entries.set(fullKey, entry);
  }
}
