import { describe, expect, it } from 'vitest';
import { DEFAULT_IMAGE_SIZES, imagePath, imageUrl } from '../../src/tools/images.js';
import { fixture } from '../fixtures/index.js';
import { audits, connect, expectNoSecrets } from './harness.js';

const CONFIGURATION = 'GET /3/configuration';

interface Images {
  base: string;
  posterSizes: string[];
  backdropSizes: string[];
  profileSizes: string[];
}

describe('image sizes', () => {
  it('fetches the sizes from /configuration once and lists them in an images block', async () => {
    const { call, tmdb, lines } = await connect({ coldImageSizes: true });
    const configuration = fixture('tmdb/configuration') as { images: Record<string, string[]> };
    // A size TMDb adds later shows up without a code change.
    configuration.images.poster_sizes = ['w92', 'w2000', 'original'];
    tmdb.state.fixtures.set(CONFIGURATION, configuration);
    tmdb.state.fixtures.set('GET /3/trending/all/day', fixture('tmdb/trending-all-day'));

    const result = await call('trending');
    expect(result.isError).toBeFalsy();
    expect((result.structuredContent as { images: Images }).images).toEqual({
      base: 'https://image.tmdb.org/t/p/',
      posterSizes: ['w92', 'w2000', 'original'],
      backdropSizes: ['w300', 'w780', 'w1280', 'original'],
      profileSizes: ['w45', 'w185', 'h632', 'original'],
    });
    expect(audits(lines)[0]?.details).toMatchObject({ tmdbCalls: 2 });

    await call('trending', { page: 2 });
    expect(tmdb.state.requests.filter((r) => r.startsWith(CONFIGURATION))).toHaveLength(1);
    expectNoSecrets([...lines, JSON.stringify(result)]);
  });

  it('keeps only well-formed sizes and our own image base', async () => {
    const { call, tmdb } = await connect({ coldImageSizes: true });
    tmdb.state.fixtures.set(CONFIGURATION, {
      images: {
        secure_base_url: 'https://images.example.com/',
        poster_sizes: ['w92', '../x', 'w342?q=1', 'original'],
        backdrop_sizes: [],
        profile_sizes: ['w45'],
      },
    });
    tmdb.state.fixtures.set('GET /3/trending/all/day', fixture('tmdb/trending-all-day'));
    const result = await call('trending');
    const images = (result.structuredContent as { images: Images }).images;
    expect(images.base).toBe('https://image.tmdb.org/t/p/');
    expect(images.posterSizes).toEqual(['w92', 'original']);
    // An empty list falls back to the known sizes.
    expect(images.backdropSizes).toEqual([...DEFAULT_IMAGE_SIZES.backdrop]);
    expect(images.profileSizes).toEqual(['w45']);
    expect(JSON.stringify(result)).not.toContain('example.com');
  });

  it('falls back to the known sizes when /configuration fails, and tries again next time', async () => {
    const { call, tmdb } = await connect({ coldImageSizes: true });
    tmdb.state.fixtures.set('GET /3/trending/all/day', fixture('tmdb/trending-all-day'));
    const result = await call('trending');
    expect(result.isError).toBeFalsy();
    const images = (result.structuredContent as { images: Images }).images;
    expect(images.posterSizes).toEqual([...DEFAULT_IMAGE_SIZES.poster]);

    tmdb.state.fixtures.set(CONFIGURATION, fixture('tmdb/configuration'));
    await call('trending', { page: 2 });
    expect(tmdb.state.requests.filter((r) => r.startsWith(CONFIGURATION))).toHaveLength(2);
  });
});

describe('imagePath and imageUrl', () => {
  it('builds a URL at one size', () => {
    expect(imagePath('/abc.jpg')).toBe('/abc.jpg');
    expect(imageUrl('/abc.jpg', 'w342')).toBe('https://image.tmdb.org/t/p/w342/abc.jpg');
  });

  it('gives null for missing and malformed paths', () => {
    for (const path of [null, undefined, '', '/..', '/../etc/passwd', 'https://x.example/a.jpg']) {
      expect(imagePath(path)).toBeNull();
      expect(imageUrl(path, 'w342')).toBeNull();
    }
  });
});
