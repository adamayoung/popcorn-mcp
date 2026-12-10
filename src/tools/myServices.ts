import { z } from 'zod';
import { isEpgError } from '../epg/types.js';
import type { ToolContext } from '../mcp/context.js';
import { id, parse } from '../tmdb/api.js';
import { JUSTWATCH_ATTRIBUTION } from '../tmdb/urls.js';
import { resolveProviders } from './resolve.js';
import { jsonResult } from './result.js';
import { cached, type MediaType, type Title, tmdbCalls } from './shared.js';

/**
 * "My services": the mainstream UK streaming apps, so trending, recommendations and search can
 * keep only what is watchable on them, plus UK free-to-air TV (src/epg/freeToAir.ts). Ids are
 * TMDb's GB watch providers, checked against /3/watch/providers (movie and tv, GB) on
 * 2026-12-10. One entry can hold several ids: ad tiers, kids profiles and premium tiers are
 * listed separately by TMDb but are the same app. Edit freely.
 */
export const MY_SERVICES: readonly { name: string; ids: readonly number[] }[] = [
  { name: 'Netflix', ids: [8, 1796, 175] },
  { name: 'Prime Video', ids: [9, 2100] },
  { name: 'Disney+', ids: [337] },
  { name: 'Apple TV', ids: [350] },
  { name: 'NOW', ids: [39, 591] },
  { name: 'Sky Go', ids: [29] },
  { name: 'Paramount+', ids: [531, 2303, 2304] },
  { name: 'HBO Max', ids: [1899] },
  { name: 'Discovery+', ids: [524] },
  { name: 'BBC iPlayer', ids: [38] },
  { name: 'ITVX', ids: [41, 2300] },
  { name: 'Channel 4', ids: [103, 2311] },
  { name: '5', ids: [333] },
  { name: 'U', ids: [137] },
  { name: 'STV Player', ids: [593] },
  { name: 'S4C Clic', ids: [2663] },
  { name: 'Pluto TV', ids: [300] },
  { name: 'Tubi', ids: [73] },
  { name: 'YouTube (free)', ids: [235] },
];

/** The inputs trending, recommendations and search share. */
export const myServicesInputs = {
  my_services: z
    .boolean()
    .default(false)
    .describe(
      'true: only titles on the main UK streaming apps (Netflix, Prime Video, Disney+, Apple ' +
        'TV, NOW, Paramount+, HBO Max, iPlayer, ITVX, Channel 4, 5 and more: subscription, ' +
        'free or with ads, not rent or buy) or airing on UK free-to-air TV in the next 7 ' +
        'days. Each result then says where. Use for "what can I actually watch?".',
    ),
  services: z
    .array(z.union([z.string().trim().min(1).max(60), z.number().int().positive()]))
    .min(1)
    .max(10)
    .optional()
    .describe(
      'Only titles on these services instead, by name or id ("Netflix", "iPlayer"). Implies ' +
        'my_services, without free-to-air TV.',
    ),
};

/** Subscription, free and ad-funded: what "on" a service means. */
const ProviderEntries = z
  .array(z.object({ provider_id: z.number().int() }))
  .max(500)
  .optional();
const WatchProviders = z.object({
  results: z
    .record(
      z.string(),
      z.object({ flatrate: ProviderEntries, free: ProviderEntries, ads: ProviderEntries }),
    )
    .optional(),
});

/** How many TMDb pages a filtered list reads at most to fill one page of results. */
export const MAX_SCAN_PAGES = 3;
/** The last page TMDb serves, whatever `total_pages` says. */
const TMDB_MAX_PAGE = 500;
/** A filtered page reads another upstream page while it has fewer results than this. */
export const MIN_FILL = 10;
const CONCURRENCY = 5;

export interface ServiceSet {
  /** The curated set (my_services), not a list the caller named. */
  mine: boolean;
  /** Service name per TMDb provider id. */
  byId: Map<number, string>;
  /** Whether airings on free-to-air TV count. */
  freeToAir: boolean;
  /** For the result: what was filtered on. */
  label: string[];
  tmdbCalls: number;
}

/** The set a call asked for, or undefined when it asked for no filter. */
export async function serviceSet(
  context: ToolContext,
  input: { my_services: boolean; services?: (string | number)[] | undefined },
  type: MediaType,
  region: string,
): Promise<ServiceSet | undefined> {
  if (input.services !== undefined) {
    const { providers, tmdbCalls: calls } = await resolveProviders(
      context,
      input.services,
      type,
      region,
    );
    return {
      mine: false,
      byId: new Map(providers.map((p) => [p.id, p.name])),
      freeToAir: false,
      label: providers.map((p) => p.name),
      tmdbCalls: calls,
    };
  }
  if (!input.my_services) return undefined;
  const byId = new Map<number, string>();
  for (const service of MY_SERVICES) for (const pid of service.ids) byId.set(pid, service.name);
  return {
    mine: true,
    byId,
    freeToAir: region === 'GB',
    label: [...MY_SERVICES.map((s) => s.name), ...(region === 'GB' ? ['UK free-to-air TV'] : [])],
    tmdbCalls: 0,
  };
}

/** Where a title is watchable within the set. */
export interface Availability {
  on: string[];
  onTv?: { channel: string; start: string };
}

/**
 * Which of the set's services carry each title (one cached watch/providers call per title, a
 * few at a time), and, when free-to-air counts, its next free-to-air airing.
 */
export async function availability(
  context: ToolContext,
  titles: readonly Title[],
  set: ServiceSet,
  region: string,
): Promise<{ found: Map<Title, Availability>; tmdbCalls: number; liveTvUnavailable: boolean }> {
  const found = new Map<Title, Availability>();
  let calls = 0;
  let liveTvUnavailable = false;
  const check = async (title: Title) => {
    const result = await cached(
      context,
      'details',
      `providers:${title.type}:${title.id}`,
      async () =>
        parse(
          WatchProviders,
          await context.tmdb.get(`3/${title.type}/${id(title.id)}/watch/providers`),
        ),
    );
    calls += tmdbCalls(result);
    const country = result.value.results?.[region];
    const on = new Set<string>();
    for (const entry of [
      ...(country?.flatrate ?? []),
      ...(country?.free ?? []),
      ...(country?.ads ?? []),
    ]) {
      const name = set.byId.get(entry.provider_id);
      if (name !== undefined) on.add(name);
    }
    let onTv: Availability['onTv'];
    if (set.freeToAir && !liveTvUnavailable) {
      try {
        const airings = await context.epg.airingsFor(
          { id: title.id, type: title.type },
          { tvRegion: context.defaults.tvRegion, days: 7, limit: 1, freeToAir: true },
        );
        const free = airings.airings[0];
        if (free !== undefined) onTv = { channel: free.channel, start: free.start };
      } catch (error) {
        // Any EPG failure, the default region missing included, only loses the TV half.
        if (!isEpgError(error)) throw error;
        liveTvUnavailable = true;
      }
    }
    if (on.size > 0 || onTv !== undefined) {
      found.set(title, { on: [...on], ...(onTv === undefined ? {} : { onTv }) });
    }
  };
  const queue = [...titles];
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      for (let title = queue.shift(); title !== undefined; title = queue.shift()) {
        await check(title);
      }
    }),
  );
  return { found, tmdbCalls: calls, liveTvUnavailable };
}

/**
 * Fill one page of titles on the set: read upstream pages from `page` (at most MAX_SCAN_PAGES)
 * while fewer than MIN_FILL are kept, keeping every match of each page read, in upstream order.
 * `nextPage` is the upstream page to ask for next, so paging stays stable and nothing is
 * skipped.
 */
export async function filteredPage(
  context: ToolContext,
  set: ServiceSet,
  region: string,
  page: number,
  load: (page: number) => Promise<{ titles: Title[]; totalPages: number; tmdbCalls: number }>,
): Promise<{
  results: (Title & Availability)[];
  scanned: number;
  nextPage?: number;
  tmdbCalls: number;
  liveTvUnavailable: boolean;
}> {
  const results: (Title & Availability)[] = [];
  const seen = new Set<string>();
  let calls = set.tmdbCalls;
  let scanned = 0;
  let current = page;
  let totalPages = page;
  let liveTvUnavailable = false;
  while (current < page + MAX_SCAN_PAGES && current <= totalPages) {
    const upstream = await load(current);
    // TMDb reports more pages than it serves: anything past 500 is an error.
    totalPages = Math.min(upstream.totalPages, TMDB_MAX_PAGE);
    calls += upstream.tmdbCalls;
    const fresh = upstream.titles.filter((t) => !seen.has(`${t.type}:${t.id}`));
    for (const t of fresh) seen.add(`${t.type}:${t.id}`);
    scanned += fresh.length;
    const checked = await availability(context, fresh, set, region);
    calls += checked.tmdbCalls;
    liveTvUnavailable ||= checked.liveTvUnavailable;
    for (const title of fresh) {
      const where = checked.found.get(title);
      if (where !== undefined) results.push({ ...title, ...where });
    }
    current += 1;
    if (results.length >= MIN_FILL) break;
  }
  return {
    results,
    scanned,
    ...(current <= totalPages ? { nextPage: current } : {}),
    tmdbCalls: calls,
    liveTvUnavailable,
  };
}

/** The answer when a list was filtered to a set of services. */
export function filteredResult(
  head: Record<string, unknown>,
  set: ServiceSet,
  page: number,
  filtered: Awaited<ReturnType<typeof filteredPage>>,
) {
  const notes: string[] = [];
  if (filtered.results.length === 0) {
    notes.push(
      `Nothing on ${set.mine ? 'the main UK services or free-to-air TV' : set.label.join(', ')} ` +
        `in the ${filtered.scanned} titles checked.`,
    );
  }
  if (filtered.liveTvUnavailable) notes.push('Live TV data is unavailable right now.');
  return jsonResult(
    {
      ...head,
      ...(set.mine ? { myServices: true } : { services: set.label }),
      results: filtered.results,
      page,
      ...(filtered.nextPage === undefined ? {} : { nextPage: filtered.nextPage }),
      scanned: filtered.scanned,
      ...(notes.length === 0 ? {} : { note: notes.join(' ') }),
      attribution: JUSTWATCH_ATTRIBUTION,
    },
    {
      count: filtered.results.length,
      scanned: filtered.scanned,
      tmdbCalls: filtered.tmdbCalls,
    },
  );
}
