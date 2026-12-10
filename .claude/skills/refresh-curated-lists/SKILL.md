---
name: refresh-curated-lists
description: Re-check tv-mcp's hand-kept lists (MY_SERVICES provider ids, FREE_TO_AIR_CHANNELS, PROVIDER_ALIASES) against live TMDb GB providers and the EPG's channel names, and update them.
---

# Refresh the curated lists

TMDb renames and re-ids watch providers, and Sky and Freeview line-ups change. These lists are
hand-kept:

- `MY_SERVICES` in `src/tools/myServices.ts`: the UK apps for `my_services`, as TMDb GB
  provider ids, with ad, kids and premium tiers grouped under one app.
- `FREE_TO_AIR_CHANNELS` in `src/epg/freeToAir.ts`: the Freeview channels, matched to Sky names
  by compact prefix.
- `PROVIDER_ALIASES` in `src/tools/resolve.ts`: everyday names that map onto TMDb's names (both
  ways round when TMDb renamed something).

## 1. Get the live provider list

There is no TMDb token in cloud sessions. Get the list one of these ways:

- call tv-mcp's `list_providers` (type `both`, region `GB`, limit 200, more pages if needed)
  through the deployed connector;
- or `npm run smoke -- list_providers '{"limit":200}'` on a machine with the token.

Never guess ids from memory.

## 2. Update `MY_SERVICES`

- For each app, find every TMDb entry that is the same app (for example "Netflix Standard with
  Ads"), and leave out Amazon and Apple TV "channels".
- Add mainstream UK apps that have appeared, and remove ones TMDb no longer lists.
- Ask the owner before adding niche ones.
- Replace `test/fixtures/tmdb/gb-providers-2026-12.json` with the new list. Rename it with the
  new month and update the test in `test/tools/myServices.test.ts`, which checks every id is in
  it.
- Update the comment's "checked on" date.

## 3. Update aliases

If TMDb renamed an app, make sure the old and new everyday names both resolve. Add cases to
`test/tools/resolve.test.ts`. An exact name always wins over an alias.

## 4. Update free-to-air channels

- Check the current Freeview line-up (Freeview's own channel list, or a current list of DTT
  channels).
- For each new channel, find its Sky name in the EPG (`channels.json` at
  `https://epg.adam-young.co.uk/channels.json`, or `list_channels`) and check the compact prefix
  matches it and doesn't catch Sky-only channels. "Drama" must not catch "Sky Drama", for
  example.
- Add positive and negative cases to the `free-to-air channels` test.

## 5. Gate and ship

`npm run format && npm run check`, then a PR that lists what was added, removed or renamed, and
where the live data came from.
