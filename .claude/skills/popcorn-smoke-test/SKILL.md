---
name: popcorn-smoke-test
description: Run popcorn-mcp locally or against a deployed server and smoke-test every tool against the real TMDb and Popcorn EPG (npm run smoke).
---

# Smoke test against real TMDb and the EPG

Unit tests use recorded fixtures only. This runs the real server against TMDb and the live EPG to
catch what fixtures can't: TMDb's actual answers and rate limits, the EPG sync, sign-in, and that
every tool is still read-only.

## Where it can run

It needs a TMDb API Read Access Token and outbound access to `api.themoviedb.org` and
`epg.adam-young.co.uk`. Cloud sessions have the hosts but usually not the token, so run it on the
developer's own machine (a Remote Control session or a local terminal), or against the deployed
server, which has its token in Key Vault.

Sign-in opens a browser (TMDb's approval page, or the interim passphrase page). Without a
browser, pass an access token in `MCP_ACCESS_TOKEN` instead.

## Secrets

- The person supplies `TMDB_ACCESS_TOKEN` in their own shell or `.env` (gitignored). Never ask
  them to paste it into chat, and never write it to a file, a commit, memory or a log.
- The smoke script keeps OAuth tokens in memory and never prints them. Don't echo
  `MCP_ACCESS_TOKEN` or Authorization headers either.

## Steps

```sh
npm ci
cp .env.example .env                       # fill in OAUTH_TOKEN_KEY, TMDB_ACCESS_TOKEN, ALLOWED_USERS
npm run dev                                # terminal 1, http://localhost:3000
curl -s localhost:3000/healthz             # {"status":"ok",...}

npm run smoke                              # terminal 2: signs in in the browser, runs every tool
npm run smoke -- whats_on '{"at":"21:00","kind":"film"}'   # one tool
MCP_URL=https://mcp.example.com/mcp npm run smoke           # the deployed server
```

The default run lists the tools (fails if any isn't `readOnlyHint: true`, or has no case in
`scripts/smoke.ts`), then makes one real call per tool in README order and exits non-zero if any
call returns `isError`. Planned tools the server doesn't register yet are listed and skipped.

## Reading the results

- `TMDb refused this server's access token`: `TMDB_ACCESS_TOKEN` is wrong, revoked, or the v3
  API key instead of the Read Access Token. On Azure, check the `tmdb-access-token` secret and
  that the app's identity can read the vault.
- `live TV data is unavailable`: the EPG sync failed. Check `curl -sI
https://epg.adam-young.co.uk/manifest.json` and the server log.
- `rate limited`: TMDb's limit, or our per-account limits (`READ_CALLS_PER_MINUTE`). Wait rather
  than retry in a loop.
- `not allowed` at sign-in: the account id isn't in `ALLOWED_USERS`; the page shows the id.
- Also check the server log: it must not contain the TMDb token, an Authorization header or a
  search query string.

## Reporting

Report pass/fail per tool, timings that look slow, and any errors. Results are public catalogue
data, so quoting titles is fine; don't quote tokens or the account id.
