# CLAUDE.md

Read-only MCP server for movies, TV and where to watch them in the UK, served over the MCP
Streamable HTTP transport. TypeScript, ESM, Node >= 22, official `@modelcontextprotocol/sdk`,
Express 5, zod 4, vitest. Modelled on `adamayoung/tado-mcp`. Data: TMDb (v3, the server's read
token) and the Popcorn EPG (`https://epg.adam-young.co.uk`, static JSON, no auth). `README.md` has
the user-facing docs; `docs/deploy.md` the Azure setup.

## Commands

```sh
npm ci
npm run check        # typecheck + lint + format:check + tests. THE gate: run before every commit/PR
npm test             # vitest only; `npx vitest run test/tools` for one area
npm run format       # prettier --write (format:check fails otherwise)
npm run dev          # tsx watch src/index.ts, listens on 0.0.0.0:3000
npm run build        # tsc -> dist/ (src only)
```

CI (`.github/workflows/ci.yml`, workflow name `CI`) runs the same steps plus `npm run build` on
Node 22 and 24, and builds and starts the Docker image. `deploy.yml` pushes
`ghcr.io/adamayoung/popcorn-mcp` and deploys to Azure App Service after CI passes on main.

## Non-negotiable rules

1. **Read-only.** Every tool registers with `READ_ONLY` (`src/tools/result.ts`) and only sends
   GETs to TMDb v3 and the EPG. No TMDb account, session, rating, list or auth tools, ever. The
   only non-GET TMDb calls are the v4 sign-in approval (`src/oauth/`).
2. **`TMDB_ACCESS_TOKEN` is never logged or shown.** It reaches TMDb only as a bearer header from
   `TmdbApi` (`src/tmdb/api.ts`). Never in a log line, error message, tool result or test
   snapshot. TMDb's own error text is never passed through. Log paths, never query strings (they
   hold the user's search text). `no-console` is a lint error. Tool tests assert
   `expectNoSecrets()` (`test/tools/harness.ts`).
3. **Fixed upstreams over HTTPS.** `src/tmdb/urls.ts` bases, `redirect: 'error'`, every URL
   checked to stay under its base, ids validated with `id()` before they go into a path, user text
   only in query parameters.
4. **Lean outputs.** Never return raw TMDb or EPG JSON. Titles use `titleSummary()` (id, type,
   title, year, overview cut to 200 chars, rating, poster URL, TMDb URL); airings use the `Airing`
   shape (`src/epg/types.ts`). A page of results should stay well under 10 KB.
5. **JustWatch attribution.** Any result with watch-provider data carries
   `attribution: JUSTWATCH_ATTRIBUTION` (`src/tmdb/urls.ts`). TMDb's terms require it.
6. **EPG gotchas.** `channelNumber` is an opaque string (radio `"0101"` is not TV `"101"`); use
   `type` to split TV from radio. Regions are `(bouquet, subBouquet)` pairs. Optional fields are
   omitted, never null. Times are epoch seconds UTC; show them with `londonIso()` (`src/time.ts`).
   Sync per the popcorn-epg README: manifest, hash compare, fetch only changed days, ETags.
7. **Live TV failing never breaks streaming.** If the EPG is unreachable, streaming tools still
   answer and say live TV data is unavailable (`EpgError('unavailable')`).
8. **Tests make no live calls.** `test/fakeTmdb.ts` and the EPG fake answer from recorded
   fixtures in `test/fixtures/`. The opt-in smoke test (`npm run smoke`) is the only thing that
   calls the real APIs.

## Layout

```
src/index.ts          entry: loadConfig, logger, listen, graceful shutdown
src/config.ts         env vars, validated with zod (PUBLIC_URL, OAUTH_TOKEN_KEY, TMDB_ACCESS_TOKEN required)
src/http/app.ts       Express: /healthz, POST /mcp, request log, wiring
src/auth/             middleware.ts (bearer only), session.ts (PopcornSession), allowList.ts, limiters
src/oauth/            stateless OAuth server (sealer, provider, router, login page, replay)
src/tmdb/             api.ts (TmdbApi: GET, one 429 retry), errors.ts, urls.ts
src/epg/              types.ts (Airing, EpgSource, EpgError: the contract), the EPG store
src/cache.ts          TtlCache: shared in-memory cache of TMDb answers, lifetimes per CacheKind
src/time.ts           Europe/London formatting
src/mcp/              context.ts (ToolContext), server.ts (instructions; rate limits + audit wrapper)
src/tools/            index.ts (module order = README order), result.ts, shared.ts (inputs, cached(),
                      titleSummary()), one module per area
test/                 mirrors src; test/tools/harness.ts connects an MCP client in memory
```

## How tools are built

- Register in `register(server, context)` with a snake_case name, `title`, a description that
  says when to use it with short example questions (and which sibling tool to use instead), a
  raw zod `inputSchema` (`.describe()` every field, bound sizes) and `READ_ONLY`. List the module
  in `src/tools/index.ts`; keep the README table in the same order (`test/readme.test.ts`).
- Wrap the body in `runTool(context, name, async () => ...)` and return `jsonResult(data,
details)`; `details` are audit facts (counts, `tmdbCalls`). Never queries or ids in audit.
- Fetch TMDb through `cached(context, kind, key, load)` with `context.tmdb.get(path, query)` and
  `parse(schema, body)`. The key holds every input that changes the answer (language, region).
- Accept names as well as ids for providers, genres and channels; an unknown name is an
  `invalid` error listing the closest matches.
- Tests come first: `connect()` from `test/tools/harness.ts`, fixtures shaped like real answers,
  assert the result shape, the TMDb calls made (`tmdb.state.requests`), a repeat served from
  cache, the error paths, and `expectNoSecrets`.

## Style

- Prettier (single quotes, 100 cols) and typescript-eslint `recommendedTypeChecked`. Use
  `import type` for type-only imports and `.js` extensions on relative imports (NodeNext).
- `strict` + `noUncheckedIndexedAccess`: handle `undefined` from indexing instead of using `!`.
- Private class state uses `#fields`. Short doc comments explain why, not what.
- TypeScript is pinned to `~6.0` because typescript-eslint doesn't support 7 yet. Don't bump it.
- Public repo: no personal data. Use placeholders such as `mcp.example.com`.
