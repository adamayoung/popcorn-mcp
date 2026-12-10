import { beforeAll, describe, expect, it } from 'vitest';
import { genreFilter } from '../../src/epg/genres.js';
import { cleanTitle } from '../../src/epg/slim.js';
import { EpgStore } from '../../src/epg/store.js';
import { isEpgError } from '../../src/epg/types.js';
import { abbreviates, type EpgView, nameMatches, nameTokens } from '../../src/epg/view.js';
import { createLogger } from '../../src/util/logger.js';
import { fakeEpg } from '../fakeEpg.js';

let view: EpgView;

beforeAll(async () => {
  const store = new EpgStore({
    fetch: fakeEpg().fetch,
    logger: createLogger({ level: 'silent' }),
    defaultTvRegion: 'East Midlands HD',
  });
  view = await store.view();
});

function errorOf(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected an error');
}

describe('cleanTitle', () => {
  it.each([
    ['New: Sister Wives', 'Sister Wives'],
    ['Long Lost Family: Born Without...', 'Long Lost Family: Born Without'],
    ['New: ...Auction House', 'Auction House'],
    ["New: I'm a Celebrity... Get Me Out of Here!", "I'm a Celebrity... Get Me Out of Here!"],
    ['Newsnight', 'Newsnight'],
  ])('%s -> %s', (raw, clean) => {
    expect(cleanTitle(raw)).toBe(clean);
  });
});

describe('region resolution', () => {
  it.each([
    ['East Midlands HD', '4101:20', 'East Midlands HD'],
    ['east midlands', '4101:20', 'East Midlands HD'],
    ['East Midlands SD', '4097:20', 'East Midlands SD'],
    ['London', '4101:1', 'London HD'],
    ['4101:20', '4101:20', 'East Midlands HD'],
    ['4109:2', '4109:2', '4109:2'],
  ])('%s', (input, key, name) => {
    expect(view.region(input)).toMatchObject({ key, name });
  });

  it('suggests close names for an unknown region', () => {
    const error = errorOf(() => view.region('East Midland'));
    expect(isEpgError(error, 'invalid')).toBe(true);
    expect(error.message).toMatch(/Closest: East Midlands HD/);
  });

  it('explains regions that are named but have no channels', () => {
    const error = errorOf(() => view.region('Grampian'));
    expect(isEpgError(error, 'not_found')).toBe(true);
    expect(error.message).toMatch(/4105, 4109 and 4110/);
  });

  it('lists only regions that have channels', () => {
    const keys = view.regions().map((r) => r.key);
    expect(keys).toEqual(['4097:1', '4097:20', '4101:1', '4101:20', '4109:2']);
  });
});

describe('channel resolution', () => {
  const em = () => view.region('East Midlands HD');

  it('numbers channels per region, as opaque strings', () => {
    const channels = view.channels(em());
    expect(channels.map((c) => c.number)).toEqual(['101', '102', '103', '313', '951', '0101']);
    expect(channels[0]).toMatchObject({ name: 'BBC One EMidHD', type: 'tv', hd: true });
    expect(view.channels(view.region('London'))[0]?.name).toBe('BBC One Lon HD');
  });

  it.each([
    ['101', 'BBC One EMidHD'],
    ['0101', 'BBC R1'],
    ['BBC One EMidHD', 'BBC One EMidHD'],
    ['bbc one emid', 'BBC One EMidHD'],
    ['BBC One', 'BBC One EMidHD'],
    ['BBC One Lon', 'BBC One Lon HD'],
    ['Film4', 'Film4 HD'],
    ['ITV', 'ITV1 HD'],
    ['bbc r1', 'BBC R1'],
  ])('%s -> %s', (input, name) => {
    expect(view.channel(em(), input).name).toBe(name);
  });

  it('rejects an unknown number', () => {
    const error = errorOf(() => view.channel(em(), '999'));
    expect(isEpgError(error, 'invalid')).toBe(true);
    expect(error.message).toMatch(/No channel is numbered 999 in East Midlands HD/);
  });

  it('lists the 5 closest names for an unknown channel', () => {
    const error = errorOf(() => view.channel(em(), 'BBC Too'));
    expect(isEpgError(error, 'invalid')).toBe(true);
    expect(error.message).toMatch(/Closest: BBC Two HD \(102\)/);
    expect((error.message.split('Closest: ')[1] ?? '').split('), ')).toHaveLength(5);
  });
});

describe('genreFilter', () => {
  it('matches names across the movie and TV lists, and ids', () => {
    expect(genreFilter(['Science Fiction'])(['Sci-Fi & Fantasy'])).toBe(true);
    expect(genreFilter(['sci-fi'])(['Science Fiction'])).toBe(true);
    expect(genreFilter([80])(['Drama', 'Crime'])).toBe(true);
    expect(genreFilter(['80'])(['Drama'])).toBe(false);
    expect(genreFilter(['Comedy'])(undefined)).toBe(false);
  });

  it('rejects unknown genres', () => {
    const error = errorOf(() => genreFilter(['Sportsball']));
    expect(isEpgError(error, 'invalid')).toBe(true);
    expect(error.message).toMatch(/Unknown genre "Sportsball"/);
  });
});

describe("Sky's abbreviated channel names", () => {
  it('splits names into words', () => {
    expect(nameTokens('SkySpMainEvHD')).toEqual(['sky', 'sp', 'main', 'ev']);
    expect(nameTokens('SkySp PL HD')).toEqual(['sky', 'sp', 'pl']);
    expect(nameTokens('BBC One EMidHD')).toEqual(['bbc', 'one', 'e', 'mid']);
    expect(nameTokens('TNTSports1 HD')).toEqual(['tnt', 'sports', '1']);
  });

  it.each([
    ['SkySpMainEvHD', 'Sky Sports Main Event', true],
    ['SkySp PL HD', 'Sky Sports Premier League', true],
    ['BBC R4', 'BBC Radio 4', true],
    ['SkySp PL HD', 'Sky Sports', false],
    ['SkySp F1 HD', 'Sky Sports Premier League', false],
  ])('%s abbreviates "%s": %s', (name, query, expected) => {
    expect(abbreviates(nameTokens(name), nameTokens(query))).toBe(expected);
  });
});

describe('nameMatches (list_channels query)', () => {
  it.each([
    ['SkySp PL HD', 'sky sports', true],
    ['SkySpMainEvHD', 'Sky Sports', true],
    ['SkySpMainEvHD', 'sky sports main', true],
    ['Sky News HD', 'sky sports', false],
    ['BBC One EMidHD', 'bbc one', true],
    ['BBC One EMidHD', 'emid', true],
    ['5 HD', '5star', false],
    ['Film4 HD', 'film', true],
  ])('%s matches "%s": %s', (name, query, expected) => {
    expect(nameMatches(name, query)).toBe(expected);
  });
});

describe('tvAirings', () => {
  it('keeps one of the same programme on regional variants, the lowest number', () => {
    const region = view.region('4101:20');
    const programmes = view.byTmdb('tv', 1871);
    const found = view.tvAirings(region, programmes, 0, Number.MAX_SAFE_INTEGER);
    expect(found.length).toBeGreaterThan(0);
    const keys = found.map((f) => `${f.programme.start}|${f.programme.title}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(found.every((f) => f.channel.number === '101')).toBe(true);
  });
});
