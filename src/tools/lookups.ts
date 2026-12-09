import { z } from 'zod';
import { parse } from '../tmdb/api.js';
import { jsonResult, READ_ONLY, runTool } from './result.js';
import { asOf, cached, languageInput, mediaTypeInput, tmdbCalls } from './shared.js';
import type { ToolModule } from './types.js';

const GenreList = z.object({
  genres: z.array(z.object({ id: z.number().int(), name: z.string().max(100) })).max(200),
});

/** Lookup lists the other tools accept names from: genres (and providers, TODO). */
export const lookupTools: ToolModule = {
  name: 'lookups',
  register(server, context) {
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
          const result = await cached(context, 'lookup', `genres:${type}:${lang}`, async () =>
            parse(GenreList, await context.tmdb.get(`3/genre/${type}/list`, { language: lang })),
          );
          return jsonResult(
            { type, genres: result.value.genres, asOf: asOf(result) },
            { count: result.value.genres.length, tmdbCalls: tmdbCalls(result) },
          );
        }),
    );
  },
};
