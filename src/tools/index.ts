import { discoverTools } from './discover.js';
import { liveTvTools } from './liveTv.js';
import { lookupTools } from './lookups.js';
import { personTools } from './person.js';
import { searchTools } from './search.js';
import { titleTools } from './titles.js';
import type { ToolModule } from './types.js';

export type { ToolModule } from './types.js';

/** Every tool module the server exposes, in the order the README lists them. */
export const defaultToolModules: readonly ToolModule[] = [
  searchTools,
  titleTools,
  discoverTools,
  lookupTools,
  personTools,
  liveTvTools,
];
