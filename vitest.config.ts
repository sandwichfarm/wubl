import { defineConfig } from 'vitest/config';

/**
 * Test files that time renders and audio analysis. They make up the
 * `timed` project and `pnpm test` runs it on its own, one file at a time, after
 * `unit`: run beside 70 other files on a CI runner, a device measured at twice
 * its real cost and failed the budget.
 */
const timed = [
  'apps/studio/test/analysis-budget.test.ts',
  'apps/studio/test/bench.test.ts',
  'apps/studio/test/workbench-budget.test.ts',
  'devices/*/test/conformance.test.ts',
  'devices/prism/test/behaviour.test.ts',
  'packages/device/test/{budget,core}.test.ts',
  'packages/engine/test/bus-budget.test.ts',
  'skills/*/template/test/conformance.test.ts',
];

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['packages/*/test/**/*.test.ts', 'devices/*/test/**/*.test.ts', 'skills/*/template/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
          exclude: timed,
        },
      },
      { extends: true, test: { name: 'timed', include: timed } },
      // Studio BDD scenarios (.feature files, quickpickle), in-memory relays and Blossom servers only.
      'apps/studio/vitest.features.config.ts',
      // Needs headless Chromium and the napplet CLI: `pnpm test:tooling` (its own CI job).
      { extends: true, test: { name: 'tooling', include: ['tests/tooling/**/*.test.ts'] } },
    ],
  },
});
