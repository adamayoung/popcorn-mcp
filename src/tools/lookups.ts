import { z } from 'zod';
import { JUSTWATCH_ATTRIBUTION } from '../tmdb/urls.js';
import { genreList, type Named, providerList, type Provider } from './resolve.js';
import { jsonResult, READ_ONLY, runTool } from './result.js';
import { asOf, languageInput, mediaTypeInput, regionInput, tmdbCalls } from './shared.js';
import type { ToolModule } from './types.js';

/** Lookup lists the other tools accept names from: streaming services and genres. */
export const lookupTools: ToolModule = {
  name: 'lookups',
  register(server, context) {
    server.registerTool(
      'list_providers',
      {
        title: 'List streaming services',
        description:
          'Streaming services TMDb tracks in a country (default GB), with ids, most prominent ' +
          'first. Other tools accept service names directly ("Netflix", "Prime", "Disney+", ' +
          '"iPlayer"), so call this only to see what exists or when a name was not recognised.',
        inputSchema: {
          type: z
            .enum(['movie', 'tv', 'both'])
            .default('both')
            .describe('Services carrying movies, TV, or both (the default).'),
          region: regionInput,
        },
        annotations: READ_ONLY,
      },
      ({ type, region }) =>
        runTool(context, 'list_providers', async () => {
          const country = region ?? context.defaults.region;
          const types = type === 'both' ? (['movie', 'tv'] as const) : ([type] as const);
          const lists = await Promise.all(types.map((t) => providerList(context, t, country)));
          const merged = new Map<number, Provider>();
          for (const list of lists) {
            for (const provider of list.value) {
              const seen = merged.get(provider.id);
              if (seen === undefined || provider.priority < seen.priority) {
                merged.set(provider.id, provider);
              }
            }
          }
          const providers: Named[] = [...merged.values()]
            .sort((a, b) => a.priority - b.priority)
            .map(({ id, name }) => ({ id, name }));
          const oldest = lists.reduce((a, b) => (b.asOf < a.asOf ? b : a));
          return jsonResult(
            {
              region: country,
              type,
              providers,
              attribution: JUSTWATCH_ATTRIBUTION,
              asOf: asOf(oldest),
            },
            { count: providers.length, tmdbCalls: tmdbCalls(...lists) },
          );
        }),
    );

    server.registerTool(
      'list_genres',
      {
        title: 'List genres',
        description:
          'TMDb genres for movies or for TV, with ids. Other tools accept genre names directly ' +
          '(e.g. "Science Fiction", "Comedy"), so call this only to see what exists. Movie and ' +
          'TV genres differ: TV has "Sci-Fi & Fantasy" where movies have "Science Fiction".',
        inputSchema: { type: mediaTypeInput, language: languageInput },
        annotations: READ_ONLY,
      },
      ({ type, language }) =>
        runTool(context, 'list_genres', async () => {
          const lang = language ?? context.defaults.language;
          const result = await genreList(context, type, lang);
          return jsonResult(
            { type, genres: result.value, asOf: asOf(result) },
            { count: result.value.length, tmdbCalls: tmdbCalls(result) },
          );
        }),
    );
  },
};
