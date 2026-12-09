import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { connect } from './tools/harness.js';

/**
 * Tools in the README that aren't registered yet. Each piece of work that registers a tool takes
 * it off this list; when it's empty, delete it. Keeps the README and the server in step.
 */
const NOT_YET_BUILT = new Set([
  'search',
  'title_details',
  'where_to_watch',
  'browse_provider',
  'trending',
  'recommendations',
  'list_providers',
  'person',
  'whats_on',
  'channel_schedule',
  'find_on_tv',
  'list_channels',
]);

function readmeTools(): string[] {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const table = /<!-- tools:start[^>]*-->([\s\S]*?)<!-- tools:end -->/.exec(readme)?.[1] ?? '';
  return [...table.matchAll(/^\| `([a-z_]+)` /gm)].map((match) => match[1] ?? '');
}

describe('README tool table', () => {
  it('lists exactly the registered tools, in order', async () => {
    const { client } = await connect();
    const registered = (await client.listTools()).tools.map((tool) => tool.name);
    const listed = readmeTools().filter((name) => !NOT_YET_BUILT.has(name));
    expect(listed.length).toBeGreaterThan(0);
    expect(registered).toEqual(listed);
  });

  it('marks every registered tool read-only', async () => {
    const { client } = await connect();
    for (const tool of (await client.listTools()).tools) {
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
    }
  });
});
