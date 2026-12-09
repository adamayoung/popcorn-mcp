# Popcorn MCP

An [MCP](https://modelcontextprotocol.io) server for exploring movies and TV and finding where to
watch them in the UK: on streaming services (from [TMDb](https://www.themoviedb.org), with
availability from [JustWatch](https://www.justwatch.com)) and on live TV (from the
[Popcorn EPG](https://github.com/adamayoung/popcorn-epg), a Sky TV guide enriched with TMDb
data). It speaks the Streamable HTTP transport on a single URL, `/mcp`. Every tool is read-only.

> Status: in development. The tools below are the agreed set; they land one area at a time.

## Tools

<!-- tools:start (checked against the registered tools by test/readme.test.ts) -->

| Tool               | What it does                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------- |
| `search`           | Find movies, TV series and people by name, optionally by type and year.                         |
| `title_details`    | A movie or series: genres, runtime or seasons, top cast, director/creators, providers, airings. |
| `where_to_watch`   | Where one title streams, is free, rents or sells in a country, plus upcoming live TV airings.   |
| `browse_provider`  | What's on a streaming service (e.g. sci-fi on Disney+), with genre, year and rating filters.    |
| `trending`         | Trending movies, series or both, today or this week.                                            |
| `recommendations`  | Titles like a given movie or series.                                                            |
| `list_providers`   | Streaming services available in a country, with ids.                                            |
| `list_genres`      | Movie or TV genres, with ids.                                                                   |
| `person`           | A person's short bio, what they're known for and a trimmed filmography.                         |
| `whats_on`         | What's on UK TV now, at a time or in a window (e.g. films this evening), by channel or genre.   |
| `channel_schedule` | One channel's schedule for a day, by name or number.                                            |
| `find_on_tv`       | Upcoming live TV airings of a title in the next 7 days, by TMDb id or title.                    |
| `list_channels`    | Sky channels and numbers in a region, and the region names.                                     |

<!-- tools:end -->

Defaults: country `GB`, language `en-GB`, times in `Europe/London`, Sky region East Midlands HD.
Each tool takes overrides.

## Endpoints

| Path                                                 | Purpose                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------ |
| `POST /mcp`                                          | MCP (stateless, JSON responses), bearer token from our OAuth |
| `GET /healthz`                                       | Health check: `{ status, version, revision? }`               |
| `/.well-known/oauth-*`, `/register`, `/authorize`, … | OAuth 2.1 server                                             |
| `POST /login`, …                                     | Sign-in                                                      |

## Connecting

Add a custom connector with the URL `https://mcp.example.com/mcp` (Claude.ai, Desktop and mobile),
or for Claude Code:

```sh
claude mcp add --transport http popcorn https://mcp.example.com/mcp
```

Then sign in when your app asks.

## Configuration

See [`.env.example`](.env.example). The main settings:

| Variable                                      | Purpose                                                      |
| --------------------------------------------- | ------------------------------------------------------------ |
| `PUBLIC_URL`                                  | The origin clients use; the MCP URL is `PUBLIC_URL/mcp`.     |
| `OAUTH_TOKEN_KEY`                             | Secret. 32 random bytes, base64. Seals every token.          |
| `TMDB_ACCESS_TOKEN`                           | Secret. The TMDb API Read Access Token every TMDb call uses. |
| `ALLOWED_USERS`                               | TMDb v4 account ids allowed in.                              |
| `DEFAULT_REGION` / `_LANGUAGE` / `_TV_REGION` | Defaults: `GB`, `en-GB`, `East Midlands HD`.                 |
| `ALLOWED_HOSTS`                               | Host headers accepted on `/mcp`.                             |
| `READ_CALLS_PER_MINUTE` / `_HOUR`             | Per-account tool call limits.                                |
| `TRUST_PROXY`                                 | `loopback` or a hop count (`1` on Azure App Service).        |

## Development

```sh
npm ci
npm run check   # typecheck, lint, format check, tests (no live calls)
npm run dev     # http://localhost:3000
```

The image is built from the `Dockerfile` and published as `ghcr.io/adamayoung/popcorn-mcp`.
Deployment: [docs/deploy.md](docs/deploy.md).

## Attribution

This product uses the TMDb API but is not endorsed or certified by TMDb. Streaming availability
data is provided by JustWatch, via TMDb. Live TV listings come from the Popcorn EPG.

## Licence

[MIT](LICENSE)
