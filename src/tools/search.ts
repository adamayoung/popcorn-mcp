import { z } from 'zod';
import { parse } from '../tmdb/api.js';
import { jsonResult, READ_ONLY, runTool } from './result.js';
import {
  asOf,
  cached,
  imageUrl,
  languageInput,
  ListItem,
  pageInput,
  paged,
  type Title,
  titleSummary,
  tmdbCalls,
  tmdbUrl,
} from './shared.js';
import type { ToolModule } from './types.js';

/** A search/multi or search/person item: a movie, a series or a person. */
const SearchItem = ListItem.extend({
  profile_path: z.string().nullish(),
  known_for_department: z.string().nullish(),
  known_for: z
    .array(z.object({ title: z.string().optional(), name: z.string().optional() }))
    .max(20)
    .optional(),
});
type SearchItem = z.infer<typeof SearchItem>;

const SearchPage = paged(SearchItem);

/** A person in search results. */
export interface PersonSummary {
  id: number;
  type: 'person';
  name: string;
  knownForDepartment?: string;
  knownFor: string[];
  profileUrl?: string;
  tmdbUrl: string;
}

function personSummary(item: SearchItem): PersonSummary {
  const profile = imageUrl(item.profile_path, 'w185');
  const department = item.known_for_department ?? undefined;
  return {
    id: item.id,
    type: 'person',
    name: item.name ?? item.title ?? '',
    ...(department === undefined || department === '' ? {} : { knownForDepartment: department }),
    knownFor: (item.known_for ?? [])
      .map((work) => work.title ?? work.name ?? '')
      .filter((title) => title !== '')
      .slice(0, 3),
    ...(profile === undefined ? {} : { profileUrl: profile }),
    tmdbUrl: tmdbUrl('person', item.id),
  };
}

const MULTI_YEAR_NOTE =
  'TMDb cannot filter an all-types search by year, so this page was filtered by year after the ' +
  'fact and people were left out; other matches may be on other pages. Search with type movie ' +
  'or tv for an exact year filter.';

export const searchTools: ToolModule = {
  name: 'search',
  register(server, context) {
    server.registerTool(
      'search',
      {
        title: 'Search movies, TV and people',
        description:
          'Find movies, TV series and people by name, to get the TMDb id every other tool ' +
          'takes. Use first for "where can I watch Severance?" (then where_to_watch), "tell ' +
          'me about Dune" (then title_details) or "what has Florence Pugh been in?" (then ' +
          'person). Set type to narrow the search, and year to pick between remakes.',
        inputSchema: {
          query: z.string().trim().min(1).max(200).describe('What to search for, e.g. "dune".'),
          type: z
            .enum(['all', 'movie', 'tv', 'person'])
            .default('all')
            .describe('What to search: all (default), movie, tv (series) or person.'),
          year: z
            .number()
            .int()
            .min(1870)
            .max(2100)
            .optional()
            .describe('Release year (movies) or first-air year (series). Ignored for people.'),
          page: pageInput,
          language: languageInput,
        },
        annotations: READ_ONLY,
      },
      ({ query, type, year, page, language }) =>
        runTool(context, 'search', async () => {
          const lang = language ?? context.defaults.language;
          const endpoint = type === 'all' ? 'multi' : type;
          const params: Record<string, string | number | boolean | undefined> = {
            query,
            include_adult: false,
            language: lang,
            page,
            primary_release_year: type === 'movie' ? year : undefined,
            first_air_date_year: type === 'tv' ? year : undefined,
          };
          const result = await cached(
            context,
            'search',
            `${endpoint}:${lang}:${page}:${type === 'movie' || type === 'tv' ? (year ?? '') : ''}:${query.toLowerCase()}`,
            async () => parse(SearchPage, await context.tmdb.get(`3/search/${endpoint}`, params)),
          );

          const results: (Title | PersonSummary)[] = [];
          for (const item of result.value.results) {
            const kind = type === 'all' ? item.media_type : type;
            if (kind === 'person') {
              if (type === 'all' && year !== undefined) continue;
              results.push(personSummary(item));
            } else if (kind === 'movie' || kind === 'tv') {
              const title = titleSummary(item, kind);
              if (type === 'all' && year !== undefined && title.year !== year) continue;
              results.push(title);
            }
          }
          const note = type === 'all' && year !== undefined ? MULTI_YEAR_NOTE : undefined;
          return jsonResult(
            {
              type,
              results,
              page: result.value.page,
              totalPages: result.value.total_pages,
              ...(note === undefined ? {} : { note }),
              asOf: asOf(result),
            },
            { count: results.length, tmdbCalls: tmdbCalls(result) },
          );
        }),
    );
  },
};
