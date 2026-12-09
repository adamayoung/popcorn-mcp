import type { ToolModule } from './types.js';

/** Tools: whats_on, channel_schedule, find_on_tv, list_channels. Not built yet. */
export const liveTvTools: ToolModule = {
  name: 'liveTv',
  register() {
    // Registered by the slice that builds these tools.
  },
};
