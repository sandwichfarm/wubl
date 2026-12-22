import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Plugin } from 'vite';

// The engine awaits Wasm initialization. Keep its glue in a single ES module
// so every consumer sees the same instance and the same linear memory.
export const engineBindings = {
  test: /\/packages\/engine\/src\/generated\/(?:bindings\/)?[a-z-]+\.js$/,
  name: 'engine',
  includeDependenciesRecursively: false,
};

// Use wasm-bindgen's streaming initializer in the page and module workers.
// The worklet accepts a precompiled module and never needs this loader.
export function rustModules(): Plugin {
  return {
    name: 'wubl-rust',
    enforce: 'pre',
    async load(id) {
      if (!/\/packages\/(engine|host|nostr)\/src\/generated\/[a-z-]+\.js$/.test(id)) return null;
      const file = basename(id);
      const glue = join(dirname(id), 'bindings', file);
      // The generated JS declares the API without starting Wasm. Bind names here
      // after initialization so a worker only loads libraries it calls. A bare
      // re-export lets the bundler bypass this module and lose the initializer.
      const names = Object.keys(await import(pathToFileURL(glue).href)).filter(name => name !== 'default');
      const code = [
        'import init, * as raw from "./bindings/' + file + '";',
        ...(file === 'engine.js' ? [
          'import { initializeEngine } from "../worker.ts";',
          'await initializeEngine(init, raw.compiledEngine);',
        ] : ['await init();']),
        ...names.map(name => 'export const ' + name + ' = raw.' + name + ';'),
      ].join('\n');
      return { code, moduleSideEffects: false };
    },
  };
}
