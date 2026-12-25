import { dirname, join, resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import base from '../../vitest.config.ts';
import features from '../../apps/studio/vitest.features.config.ts';

const hook = join(import.meta.dirname, 'rust-hooks.mjs');
const generated = JSON.parse(process.env.WUBL_BINDINGS);
const unit = base.test.projects.find(project => project.test?.name === 'unit');

function coverageProject(project) {
  return {
    ...project,
    plugins: [...(project.plugins ?? []), {
      name: 'instrumented-rust',
      enforce: 'pre',
      resolveId(source, importer) {
        if (!importer || !source.includes('generated/')) return null;
        return generated[resolve(dirname(importer), source)] ?? null;
      },
    }],
    test: {
      ...project.test,
      name: 'rust-coverage-' + project.test.name,
      setupFiles: [hook, ...(project.test.setupFiles ?? [])],
    },
  };
}

export default defineConfig({ test: { projects: [coverageProject(unit), coverageProject(features)] } });
