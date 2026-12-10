import type { UpstreamProgramme } from './upstream.js';

/**
 * One programme as the store keeps it: about a tenth of the upstream record. Times are epoch
 * seconds UTC. Optional fields are absent, never undefined-valued keys.
 */
export interface Programme {
  readonly sid: string;
  readonly start: number;
  readonly end: number;
  readonly title: string;
  readonly season?: number;
  readonly episode?: number;
  readonly premiere?: true;
  readonly tmdb?: { readonly id: number; readonly type: 'movie' | 'tv' };
  readonly genres?: readonly string[];
  readonly certification?: string;
  readonly rating?: number;
  readonly description?: string;
  /** Sky cut the title short ("The Fall And Rise Of Reggie..."), so a longer query may match. */
  readonly truncated?: true;
}

const DESCRIPTION_MAX = 200;

/**
 * Sky's title without its "New: " prefix or the "..." it cuts long titles with, at either end
 * ("New: ...Auction House" -> "Auction House"). Inner ellipses stay ("I'm a Celebrity... Get Me").
 */
export function cleanTitle(title: string): string {
  let clean = title.replace(/\s+/g, ' ').trim();
  clean = clean.replace(/^new:\s*/i, '');
  clean = clean.replace(/^(?:\.{3}|…)\s*/, '').replace(/\s*(?:\.{3}|…)$/, '');
  return clean.trim() || title.trim();
}

/** True when Sky cut the title short, so a longer query may still be this programme. */
export function isTruncated(title: string): boolean {
  return /(?:\.{3}|…)\s*$/.test(title);
}

/** Cut to `max` characters on a word boundary with an ellipsis. */
export function cut(text: string, max = DESCRIPTION_MAX): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const head = clean.slice(0, max - 1);
  const space = head.lastIndexOf(' ');
  return `${(space > max * 0.6 ? head.slice(0, space) : head).replace(/[\s,.;:]+$/, '')}…`;
}

/**
 * Shares one string instance per distinct value within a load: Sky repeats titles, genres and
 * descriptions thousands of times a week, so interning keeps the resident size down.
 */
export class Interner {
  readonly #strings = new Map<string, string>();
  readonly #lists = new Map<string, readonly string[]>();

  string(value: string): string {
    const known = this.#strings.get(value);
    if (known !== undefined) return known;
    this.#strings.set(value, value);
    return value;
  }

  list(values: readonly string[]): readonly string[] {
    const key = values.join('\u0000');
    const known = this.#lists.get(key);
    if (known !== undefined) return known;
    const list = Object.freeze(values.map((value) => this.string(value)));
    this.#lists.set(key, list);
    return list;
  }
}

/** Keep what tools show; drop keywords, watch providers, images and zero placeholders. */
export function slimProgramme(sid: string, p: UpstreamProgramme, intern: Interner): Programme {
  // The guide's matcher sometimes pins a film on an episode ("Breakfast" ep 9 -> The Breakfast
  // Club). A film has no season or episode, so such a match and the TMDb facts it brought
  // (genres, certificate, rating) are dropped. The matching itself is fixed upstream.
  const episodic = (p.seasonNumber ?? 0) > 0 || (p.episodeNumber ?? 0) > 0;
  const badFilm = episodic && p.tmdbMovieID !== undefined && p.tmdbMovieID > 0;
  const tmdb =
    !badFilm && p.tmdbMovieID !== undefined && p.tmdbMovieID > 0
      ? { id: p.tmdbMovieID, type: 'movie' as const }
      : p.tmdbTVSeriesID !== undefined && p.tmdbTVSeriesID > 0
        ? { id: p.tmdbTVSeriesID, type: 'tv' as const }
        : undefined;
  const description = p.description === undefined ? '' : cut(p.description);
  const rating =
    !badFilm && p.voteAverage !== undefined && (p.voteCount ?? 0) > 0
      ? Math.round(p.voteAverage * 10) / 10
      : undefined;
  return {
    sid,
    start: p.startTime,
    end: p.startTime + p.duration,
    title: intern.string(cleanTitle(p.title)),
    ...(p.seasonNumber !== undefined && p.seasonNumber > 0 ? { season: p.seasonNumber } : {}),
    ...(p.episodeNumber !== undefined && p.episodeNumber > 0 ? { episode: p.episodeNumber } : {}),
    ...(p.isPremiere === true ? { premiere: true as const } : {}),
    ...(tmdb === undefined ? {} : { tmdb }),
    ...(!badFilm && p.genres !== undefined && p.genres.length > 0
      ? { genres: intern.list(p.genres) }
      : {}),
    ...(badFilm || p.certification === undefined || p.certification === ''
      ? {}
      : { certification: intern.string(p.certification) }),
    ...(rating === undefined ? {} : { rating }),
    ...(description === '' ? {} : { description: intern.string(description) }),
    ...(isTruncated(p.title) ? { truncated: true as const } : {}),
  };
}

/** Lower case, letters and digits only, for matching names and titles. */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
