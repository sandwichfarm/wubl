import { quickpickle } from 'quickpickle';
import { defineProject } from 'vitest/config';

/** BDD scenarios (.feature) for the studio's nostr publishing, run by the root `pnpm test` as project `features`. */
export default defineProject({
  plugins: [quickpickle()],
  test: {
    name: 'features',
    root: import.meta.dirname,
    include: ['test/features/**/*.feature'],
    setupFiles: ['test/nostr/no-network.ts', 'test/features/steps/nostr.steps.ts', 'test/features/steps/discover.steps.ts'],
  },
});
