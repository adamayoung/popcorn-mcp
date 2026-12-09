import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { connect } from './tools/harness.js';

function readmeTools(): string[] {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const table = /<!-- tools:start[^>]*-->([\s\S]*?)<!-- tools:end -->/.exec(readme)?.[1] ?? '';
  return [...table.matchAll(/^\| `([a-z_]+)` /gm)].map((match) => match[1] ?? '');
}

describe('README tool table', () => {
  it('lists exactly the registered tools, in order', async () => {
    const { client } = await connect();
    const registered = (await client.listTools()).tools.map((tool) => tool.name);
    const listed = readmeTools();
    expect(listed).toHaveLength(13);
    expect(registered).toEqual(listed);
  });

  it('marks every registered tool read-only', async () => {
    const { client } = await connect();
    for (const tool of (await client.listTools()).tools) {
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
    }
  });
});
