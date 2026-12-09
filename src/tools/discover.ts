import type { ToolModule } from './types.js';

/** Tools: browse_provider, trending, recommendations. Not built yet. */
export const discoverTools: ToolModule = {
  name: 'discover',
  register() {
    // Registered by the slice that builds these tools.
  },
};
