import { z } from 'zod';
import type { Cached } from '../cache.js';
import type { ToolContext } from '../mcp/context.js';
import { parse } from '../tmdb/api.js';
import { isTmdbError } from '../tmdb/errors.js';
import { TMDB_IMAGE_URL } from '../tmdb/urls.js';

/** The image sizes TMDb serves, per kind, from smallest to `original`. */
export interface ImageSizes {
  readonly poster: readonly string[];
  readonly backdrop: readonly string[];
  readonly profile: readonly string[];
}

/**
 * TMDb's sizes as of 2026-12, used when /configuration can't be fetched so titles still carry
 * images. TMDb has kept these unchanged for years.
 */
export const DEFAULT_IMAGE_SIZES: ImageSizes = {
  poster: ['w92', 'w154', 'w185', 'w342', 'w500', 'w780', 'original'],
  backdrop: ['w300', 'w780', 'w1280', 'original'],
  profile: ['w45', 'w185', 'h632', 'original'],
};

/** A size is a path segment: `w342`, `h632` or `original`. Anything else is dropped. */
const Sizes = z
  .array(z.string())
  .max(20)
  .transform((sizes) => sizes.filter((size) => /^(?:[wh]\d{1,4}|original)$/.test(size)));

const Configuration = z.object({
  images: z.object({
    poster_sizes: Sizes,
    backdrop_sizes: Sizes,
    profile_sizes: Sizes,
  }),
});

/**
 * The image sizes from TMDb's /configuration, cached for a day. Only the sizes are taken: the
 * base URL stays our fixed `TMDB_IMAGE_URL`. If TMDb can't be reached, the known defaults are
 * used (and not cached, so the next call tries again).
 */
export async function imageSizes(
  context: ToolContext,
): Promise<{ sizes: ImageSizes; tmdbCalls: number }> {
  let result: Cached<ImageSizes>;
  try {
    result = await context.cache.get('lookup', 'configuration', async () => {
      const { images } = parse(Configuration, await context.tmdb.get('3/configuration'));
      const pick = (sizes: string[], fallback: readonly string[]) =>
        sizes.length > 0 ? sizes : fallback;
      return {
        poster: pick(images.poster_sizes, DEFAULT_IMAGE_SIZES.poster),
        backdrop: pick(images.backdrop_sizes, DEFAULT_IMAGE_SIZES.backdrop),
        profile: pick(images.profile_sizes, DEFAULT_IMAGE_SIZES.profile),
      };
    });
  } catch (error) {
    if (!isTmdbError(error)) throw error;
    context.logger.warn('tmdb configuration unavailable, using default image sizes', {
      kind: error.kind,
    });
    return { sizes: DEFAULT_IMAGE_SIZES, tmdbCalls: 1 };
  }
  return { sizes: result.value, tmdbCalls: result.fromCache ? 0 : 1 };
}

/** Appended to the description of every tool whose results carry images. */
export const IMAGES_NOTE =
  ' Titles carry posterPath and backdropPath (people profilePath; null when TMDb has none) and ' +
  'a ready-made posterUrl (w342) or profileUrl (w185); for another size use the images block: ' +
  'base + size + path.';

/** The size of the ready-made `posterUrl` on every title. */
export const POSTER_URL_SIZE = 'w342';
/** The size of the ready-made `profileUrl` on every person (TMDb has no w342 profile size). */
export const PROFILE_URL_SIZE = 'w185';

/**
 * The one `images` block a result carries: the base and every size TMDb serves, so a client can
 * build any size from an item's `posterPath`, `backdropPath` or `profilePath` as
 * `base + size + path`.
 */
export interface ImagesBlock {
  base: string;
  posterSizes: readonly string[];
  backdropSizes: readonly string[];
  profileSizes: readonly string[];
}

export function imagesBlock(sizes: ImageSizes): ImagesBlock {
  return {
    base: TMDB_IMAGE_URL,
    posterSizes: sizes.poster,
    backdropSizes: sizes.backdrop,
    profileSizes: sizes.profile,
  };
}

/** A TMDb image path ("/abc.jpg"), or null when TMDb has none (or sent something malformed). */
export function imagePath(path: string | null | undefined): string | null {
  return path !== null && path !== undefined && /^\/[A-Za-z0-9_-]+\.[a-z]{3,4}$/.test(path)
    ? path
    : null;
}

/** A full image URL at one size, or null when there is no image. */
export function imageUrl(path: string | null | undefined, size: string): string | null {
  const clean = imagePath(path);
  return clean === null ? null : `${TMDB_IMAGE_URL}${size}${clean}`;
}
