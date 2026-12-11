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

/** A full image URL for each size, keyed by size: `{ w92: 'https://…', original: 'https://…' }`. */
export type ImageUrls = Record<string, string>;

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

/** A URL for each size of a TMDb image path, or undefined when there is no (valid) path. */
export function imageUrls(
  path: string | null | undefined,
  sizes: readonly string[],
): ImageUrls | undefined {
  if (path === null || path === undefined || !/^\/[A-Za-z0-9_-]+\.[a-z]{3,4}$/.test(path))
    return undefined;
  if (sizes.length === 0) return undefined;
  return Object.fromEntries(sizes.map((size) => [size, `${TMDB_IMAGE_URL}${size}${path}`]));
}
