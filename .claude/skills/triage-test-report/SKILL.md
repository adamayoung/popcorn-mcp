---
name: triage-test-report
description: Turn a tester's or smoke run's findings about tv-mcp into fixes, sorting each into tv-mcp (fix here, test first) or popcorn-epg (flag, maybe guard), then ship one PR.
---

# Triage a test report

Use this when someone pastes findings from using tv-mcp (another Claude session's workout, a
smoke run, Adam's notes) and asks for them to be fixed.

## 1. List every finding

Number each finding with the tool, the input and what was wrong. Keep "ideas" separate from
bugs: an idea that changes behaviour or adds inputs is the owner's call, so propose it and don't
build it unasked.

## 2. Decide where each one belongs

Read `docs/data.md` first. Many findings are known data quirks.

| Symptom                                                                      | Where                                                                                               |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Wrong TMDb id or film on a guide listing; bogus rating, genre or certificate | popcorn-epg (matching). Here, at most a guard in `src/epg/slim.ts`                                  |
| Title cut short and continued in the description                             | popcorn-epg                                                                                         |
| Odd season/episode numbers                                                   | popcorn-epg                                                                                         |
| `asOf` many hours old                                                        | popcorn-epg publisher. Check `curl -s https://epg.adam-young.co.uk/manifest.json` for `generatedAt` |
| Same showing listed several times                                            | tv-mcp: `tvAirings` dedupe in `src/epg/view.ts`                                                     |
| A film listed in two parts around a filler                                   | tv-mcp: `joinSplits` in `src/epg/view.ts`                                                           |
| A name not resolving (provider, genre, channel)                              | tv-mcp: `src/tools/resolve.ts` aliases, or `channel()` / `nameMatches` in `view.ts`                 |
| A time format rejected                                                       | tv-mcp: `parseWhen` / `parseDay` in `src/epg/clock.ts`                                              |
| Too big or too noisy a result                                                | tv-mcp: paging, limits, filters                                                                     |
| Weak TMDb answers (recommendations)                                          | tv-mcp: blend, filter or rank, never invent data                                                    |

Check before you blame upstream. Reproduce with the fixtures, or read the live data: the EPG is
public. A finding can be already fixed on `main` if the tester used an older deploy, so check
`git log` and whether `deploy.yml` has run.

## 3. Fix the tv-mcp ones, test first

For each finding, write a failing test that reproduces it with fixtures shaped like the real data
(synthetic `EpgView` data is fine; see `test/epg/view.test.ts`). Then fix it, and check the test
failed before the fix. Keep each fix as small as the finding. `npm run check` must pass.

## 4. Ship and report

- One PR for the batch, with a section per finding and a "Left to popcorn-epg" section.
- Merge when CI is green if the owner has said to.
- Reply with what was fixed, what is upstream (with the evidence, e.g. the manifest
  `generatedAt`), and any ideas that need the owner's decision.
