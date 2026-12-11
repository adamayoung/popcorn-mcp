import { describe, expect, it } from 'vitest';
import { DEFAULT_IMAGE_SIZES, imageUrls } from '../../src/tools/images.js';
import { fixture } from '../fixtures/index.js';
import { audits, connect, expectNoSecrets } from './harness.js';

const CONFIGURATION = 'GET /3/configuration';

interface Page {
  results: { posterUrls?: Record<string, string>; backdropUrls?: Record<string, string> }[];
}

describe('image sizes', () => {
  it('fetches the sizes from /configuration once and builds a URL for each', async () => {
    const { call, tmdb, lines } = await connect({ coldImageSizes: true });
    const configuration = fixture('tmdb/configuration') as { images: Record<string, string[]> };
    // A size TMDb adds later shows up without a code change.
    configuration.images.poster_sizes = ['w92', 'w2000', 'original'];
    tmdb.state.fixtures.set(CONFIGURATION, configuration);
    tmdb.state.fixtures.set('GET /3/trending/all/day', fixture('tmdb/trending-all-day'));

    const result = await call('trending');
    expect(result.isError).toBeFalsy();
    const first = (result.structuredContent as Page).results[0];
    expect(Object.keys(first?.posterUrls ?? {})).toEqual(['w92', 'w2000', 'original']);
    expect(Object.keys(first?.backdropUrls ?? {})).toEqual(['w300', 'w780', 'w1280', 'original']);
    expect(first?.posterUrls?.w2000).toMatch(/^https:\/\/image\.tmdb\.org\/t\/p\/w2000\/\w+/);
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
    const first = (result.structuredContent as Page).results[0];
    expect(Object.keys(first?.posterUrls ?? {})).toEqual(['w92', 'original']);
    // An empty list falls back to the known sizes.
    expect(Object.keys(first?.backdropUrls ?? {})).toEqual([...DEFAULT_IMAGE_SIZES.backdrop]);
    expect(JSON.stringify(result)).not.toContain('example.com');
  });

  it('falls back to the known sizes when /configuration fails, and tries again next time', async () => {
    const { call, tmdb } = await connect({ coldImageSizes: true });
    tmdb.state.fixtures.set('GET /3/trending/all/day', fixture('tmdb/trending-all-day'));
    const result = await call('trending');
    expect(result.isError).toBeFalsy();
    const first = (result.structuredContent as Page).results[0];
    expect(Object.keys(first?.posterUrls ?? {})).toEqual([...DEFAULT_IMAGE_SIZES.poster]);

    tmdb.state.fixtures.set(CONFIGURATION, fixture('tmdb/configuration'));
    await call('trending', { page: 2 });
    expect(tmdb.state.requests.filter((r) => r.startsWith(CONFIGURATION))).toHaveLength(2);
  });
});

describe('imageUrls', () => {
  it('builds one URL per size', () => {
    expect(imageUrls('/abc.jpg', ['w92', 'original'])).toEqual({
      w92: 'https://image.tmdb.org/t/p/w92/abc.jpg',
      original: 'https://image.tmdb.org/t/p/original/abc.jpg',
    });
  });

  it('leaves out missing and malformed paths', () => {
    expect(imageUrls(null, ['w92'])).toBeUndefined();
    expect(imageUrls(undefined, ['w92'])).toBeUndefined();
    expect(imageUrls('', ['w92'])).toBeUndefined();
    expect(imageUrls('/../etc/passwd', ['w92'])).toBeUndefined();
    expect(imageUrls('https://evil.example.com/a.jpg', ['w92'])).toBeUndefined();
  });
});
