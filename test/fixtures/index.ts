import { readFileSync } from 'node:fs';

/**
 * A recorded upstream answer from test/fixtures/<dir>/<name>.json. TMDb fixtures are real TMDb
 * responses (or trimmed copies of them); EPG fixtures are cut from the published EPG.
 */
export function fixture(path: string): unknown {
  return JSON.parse(readFileSync(new URL(`./${path}.json`, import.meta.url), 'utf8')) as unknown;
}
