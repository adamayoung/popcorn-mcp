import { describe, expect, it } from 'vitest';
import { fixture } from '../fixtures/index.js';
import { audits, connect, expectNoSecrets, textOf } from './harness.js';

interface Credit {
  id: number;
  type: string;
  title: string;
  year?: number;
  role?: string;
  votes?: number;
  posterPath?: string | null;
  backdropPath?: string | null;
  posterUrl?: string | null;
}
interface PersonResult {
  id: number;
  name: string;
  knownForDepartment?: string;
  born?: string;
  died?: string;
  placeOfBirth?: string;
  bio?: string;
  profilePath: string | null;
  profileUrl: string | null;
  knownFor: { id: number; title: string }[];
  filmography: Credit[];
  tmdbUrl: string;
}

describe('person', () => {
  it('returns a short bio, what they are known for and a trimmed filmography', async () => {
    const { call, tmdb, lines } = await connect();
    tmdb.state.fixtures.set('GET /3/person/31', fixture('tmdb/person-31'));
    const result = await call('person', { id: 31 });
    expect(result.isError).toBeFalsy();
    expect(tmdb.state.requests).toEqual([
      'GET /3/person/31?append_to_response=combined_credits&language=en-GB',
    ]);
    const data = result.structuredContent as PersonResult;
    expect(data).toMatchObject({
      id: 31,
      name: 'Tom Hanks',
      knownForDepartment: 'Acting',
      born: '1956-07-09',
      placeOfBirth: 'Concord, California, USA',
      profilePath: '/xndWFsBlClOJFRdhSt4NBwiPq2o.jpg',
      profileUrl: 'https://image.tmdb.org/t/p/w185/xndWFsBlClOJFRdhSt4NBwiPq2o.jpg',
      images: { base: 'https://image.tmdb.org/t/p/' },
      tmdbUrl: 'https://www.themoviedb.org/person/31',
    });
    expect(data.died).toBeUndefined();
    expect(data.bio?.length).toBeLessThanOrEqual(600);
    expect(data.bio).toMatch(/^Thomas Jeffrey Hanks/);
    expect(data.knownFor.map((t) => t.title)).toEqual([
      'Forrest Gump',
      'Toy Story',
      'The Green Mile',
      'Saving Private Ryan',
      'Catch Me If You Can',
    ]);
    expect(data.knownFor[0]).toMatchObject({ id: 13, type: 'movie', year: 1994 });
    expect(data.filmography).toHaveLength(20);
    expect(data.filmography[0]).toMatchObject({
      id: 13,
      type: 'movie',
      title: 'Forrest Gump',
      year: 1994,
      role: 'Forrest Gump',
      posterPath: '/arw2vcBveWOVZr6pxd9XTd1TdQa.jpg',
      backdropPath: '/3h1JZGDhZ8nzxdgvkxha0qBqi05.jpg',
      posterUrl: 'https://image.tmdb.org/t/p/w342/arw2vcBveWOVZr6pxd9XTd1TdQa.jpg',
    });
    expect(data.filmography[0]).toMatchObject({
      posterPath: '/arw2vcBveWOVZr6pxd9XTd1TdQa.jpg',
      backdropPath: '/3h1JZGDhZ8nzxdgvkxha0qBqi05.jpg',
      posterUrl: 'https://image.tmdb.org/t/p/w342/arw2vcBveWOVZr6pxd9XTd1TdQa.jpg',
    });
    // Cast and crew credits on one title merge into one line.
    expect(data.filmography.find((c) => c.title === 'Cast Away')?.role).toBe(
      'Chuck Noland; Producer',
    );
    const votes = data.filmography.map((c) => c.id);
    expect(new Set(votes).size).toBe(votes.length);
    expect(JSON.stringify(data).length).toBeLessThan(10_000);
    expect(audits(lines)[0]?.details).toEqual({ count: 20, tmdbCalls: 1 });
    expectNoSecrets([...lines, JSON.stringify(result)]);
  });

  it('serves a repeat from cache and caches per language', async () => {
    const { call, tmdb } = await connect();
    tmdb.state.fixtures.set('GET /3/person/31', fixture('tmdb/person-31'));
    await call('person', { id: 31 });
    await call('person', { id: 31 });
    await call('person', { id: 31, language: 'fr-FR' });
    expect(tmdb.state.calls).toBe(2);
  });

  it('leaves talk shows and news out of known-for and filmography', async () => {
    const { call, tmdb } = await connect();
    const person = fixture('tmdb/person-31') as {
      combined_credits: { cast: Record<string, unknown>[] };
    };
    for (const credit of person.combined_credits.cast) {
      if (credit.name === 'Last Week Tonight with John Oliver') credit.vote_count = 99_999;
    }
    tmdb.state.fixtures.set('GET /3/person/31', person);
    const data = (await call('person', { id: 31 })).structuredContent as PersonResult;
    expect(data.knownFor.map((t) => t.title)).not.toContain('Last Week Tonight with John Oliver');
    expect(data.filmography.map((t) => t.title)).not.toContain(
      'Last Week Tonight with John Oliver',
    );
  });

  it('says when TMDb has no such person', async () => {
    const { call } = await connect();
    const result = await call('person', { id: 424242 });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/no title or person with that id/);
  });
});
