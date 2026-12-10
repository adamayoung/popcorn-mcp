import type { z } from 'zod';
import type { Logger } from '../util/logger.js';
import { isFreeToAir } from './freeToAir.js';
import { Interner, type Programme, slimProgramme } from './slim.js';
import { type AiringsResult, EpgError, type EpgSource } from './types.js';
import {
  ChannelsFile,
  EPG_BASE_URL,
  FILE_PATH,
  Manifest,
  RegionsFile,
  ScheduleFile,
} from './upstream.js';
import { EpgView } from './view.js';

const MINUTE = 60_000;
const DAY_SECONDS = 86_400;

export interface EpgStoreOptions {
  fetch: typeof fetch;
  logger: Logger;
  /** Sky region name used when a call doesn't give one. */
  defaultTvRegion: string;
  now?: () => number;
  baseUrl?: string;
  /** Least time between syncs once data is loaded (the EPG changes about every 12 hours). */
  refreshMs?: number;
  /** Least time between attempts while nothing has loaded yet. */
  retryMs?: number;
  /** Per-file request timeout. Day files are ~7 MB. */
  timeoutMs?: number;
}

/** What the live-TV tools need from the store. */
export interface LiveTvSource extends EpgSource {
  /** The current data, synced first when due. Throws `EpgError('unavailable')` with no data. */
  view(): Promise<EpgView>;
  readonly defaultTvRegion: string;
}

export function isLiveTvSource(source: EpgSource): source is LiveTvSource {
  return 'view' in source && typeof source.view === 'function';
}

interface StoredFile {
  hash: string;
  etag?: string;
  value: RegionsFile | ChannelsFile | readonly Programme[];
}

type Fetched<T> = { status: 'not_modified' } | { status: 'ok'; value: T; etag?: string };

/**
 * The Popcorn EPG, synced into memory the way its README asks: fetch the manifest (with
 * If-None-Match), compare each file's hash with the copy held, fetch only files that changed
 * (with If-None-Match on their last ETag), and drop days the manifest no longer lists.
 *
 * Lazy: the first live-TV call syncs, then at most once per `refreshMs`. Concurrent calls share
 * one sync. A failed sync keeps the last good data and marks it stale. Nothing goes to disk.
 */
export class EpgStore implements LiveTvSource {
  readonly defaultTvRegion: string;
  readonly #fetch: typeof fetch;
  readonly #logger: Logger;
  readonly #now: () => number;
  readonly #base: string;
  readonly #refreshMs: number;
  readonly #retryMs: number;
  readonly #timeoutMs: number;

  #files = new Map<string, StoredFile>();
  #manifestEtag: string | undefined;
  #view: EpgView | undefined;
  #stale = false;
  #lastAttempt = Number.NEGATIVE_INFINITY;
  #syncing: Promise<void> | undefined;

  constructor(options: EpgStoreOptions) {
    this.defaultTvRegion = options.defaultTvRegion;
    this.#fetch = options.fetch;
    this.#logger = options.logger;
    this.#now = options.now ?? Date.now;
    this.#base = options.baseUrl ?? EPG_BASE_URL;
    this.#refreshMs = options.refreshMs ?? 10 * MINUTE;
    this.#retryMs = options.retryMs ?? MINUTE;
    this.#timeoutMs = options.timeoutMs ?? 60_000;
  }

  async view(): Promise<EpgView> {
    const wait = this.#view === undefined ? this.#retryMs : this.#refreshMs;
    if (this.#syncing !== undefined) {
      await this.#syncing;
    } else if (this.#now() - this.#lastAttempt >= wait) {
      this.#lastAttempt = this.#now();
      this.#syncing = this.#sync().finally(() => {
        this.#syncing = undefined;
      });
      await this.#syncing;
    }
    if (this.#view === undefined) {
      throw new EpgError('unavailable', 'Live TV data is unavailable');
    }
    return this.#view;
  }

  async airingsFor(
    tmdb: { id: number; type: 'movie' | 'tv' },
    options: { tvRegion?: string; days?: number; limit?: number; freeToAir?: boolean } = {},
  ): Promise<AiringsResult> {
    const view = await this.view();
    const region = view.region(options.tvRegion ?? this.defaultTvRegion);
    const from = Math.floor(this.#now() / 1000);
    const days = Math.min(Math.max(options.days ?? 7, 1), 7);
    const found = view.tvAirings(
      region,
      view.byTmdb(tmdb.type, tmdb.id),
      from,
      from + days * DAY_SECONDS,
      (channel) => options.freeToAir !== true || isFreeToAir(channel.name),
    );
    return {
      airings: found
        .slice(0, options.limit ?? 3)
        .map(({ programme, channel }) => view.airing(programme, channel)),
      asOf: view.asOf,
      ...(view.stale ? { stale: true as const } : {}),
    };
  }

  /** One sync: never throws; failures are logged and leave the last good data in place. */
  async #sync(): Promise<void> {
    const started = this.#now();
    try {
      const manifest = await this.#get('manifest.json', this.#manifestEtag, Manifest);
      if (manifest.status === 'not_modified' && this.#view !== undefined) {
        this.#stale = false;
        this.#logger.debug('epg unchanged');
        return;
      }
      if (manifest.status === 'not_modified') {
        // A 304 with nothing held: ask again without the validator, once. A 304 to a request
        // that sent none is the upstream misbehaving, and retrying would loop.
        if (this.#manifestEtag === undefined) throw new Error('304 for the manifest unasked');
        this.#manifestEtag = undefined;
        return await this.#sync();
      }
      const { dates, files, generatedAt } = manifest.value;
      const hashes = new Map(
        files.filter((file) => FILE_PATH.test(file.path)).map((file) => [file.path, file.hash]),
      );
      const wanted = ['regions.json', 'channels.json', ...dates.map((d) => `schedules/${d}.json`)];
      const next = new Map<string, StoredFile>();
      let fetched = 0;
      for (const path of wanted) {
        const hash = hashes.get(path);
        if (hash === undefined) throw new Error(`manifest lists no ${path}`);
        const held = this.#files.get(path);
        if (held?.hash === hash) {
          next.set(path, held);
          continue;
        }
        const answer = await this.#getFile(path, held?.etag);
        if (answer.status === 'not_modified') {
          if (held === undefined) throw new Error(`304 for ${path} with nothing held`);
          next.set(path, { ...held, hash });
          continue;
        }
        fetched += 1;
        next.set(path, {
          hash,
          value: answer.value,
          ...(answer.etag === undefined ? {} : { etag: answer.etag }),
        });
      }

      const days = new Map<string, readonly Programme[]>();
      for (const date of dates) {
        days.set(date, next.get(`schedules/${date}.json`)?.value as readonly Programme[]);
      }
      const view = new EpgView(
        {
          generatedAt,
          dates,
          regions: next.get('regions.json')?.value as RegionsFile,
          channels: next.get('channels.json')?.value as ChannelsFile,
          days,
        },
        () => this.#stale,
      );
      // Swap only once everything loaded: a half-finished sync never shows.
      this.#files = next;
      this.#view = view;
      this.#manifestEtag = manifest.etag;
      this.#stale = false;
      this.#logger.info('epg synced', {
        days: dates.length,
        fetched,
        reused: wanted.length - fetched,
        ms: this.#now() - started,
      });
    } catch (error) {
      this.#stale = this.#view !== undefined;
      this.#logger.warn('epg sync failed', { error, keptOldData: this.#stale });
    }
  }

  async #getFile(path: string, etag: string | undefined): Promise<Fetched<StoredFile['value']>> {
    if (path === 'regions.json') return this.#get(path, etag, RegionsFile);
    if (path === 'channels.json') return this.#get(path, etag, ChannelsFile);
    const answer = await this.#get(path, etag, ScheduleFile);
    if (answer.status === 'not_modified') return answer;
    const intern = new Interner();
    const programmes: Programme[] = [];
    for (const channel of answer.value.channels) {
      for (const programme of channel.programmes) {
        programmes.push(slimProgramme(channel.sid, programme, intern));
      }
    }
    return {
      status: 'ok',
      value: programmes,
      ...(answer.etag === undefined ? {} : { etag: answer.etag }),
    };
  }

  /** GET one EPG file, conditionally. Paths are fixed or checked against FILE_PATH. */
  async #get<T extends z.ZodType>(
    path: string,
    etag: string | undefined,
    schema: T,
  ): Promise<Fetched<z.infer<T>>> {
    const url = new URL(path, this.#base);
    if (!url.href.startsWith(this.#base) || url.search !== '' || url.hash !== '') {
      throw new Error('bad EPG path');
    }
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (etag !== undefined) headers['If-None-Match'] = etag;
    const res = await this.#fetch(url, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(this.#timeoutMs),
    });
    this.#logger.debug('epg call', { path: url.pathname, status: res.status });
    if (res.status === 304) return { status: 'not_modified' };
    if (!res.ok) throw new Error(`EPG answered ${res.status} for ${url.pathname}`);
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success) throw new Error(`unexpected EPG data in ${url.pathname}`);
    const tag = res.headers.get('etag');
    return { status: 'ok', value: parsed.data, ...(tag === null ? {} : { etag: tag }) };
  }
}
