import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Plugin } from 'vite';
import { MIN_H, MIN_W } from './src/viewport.ts';

// The engine awaits Wasm initialization. Keep its glue in a single ES module
// so every consumer sees the same instance and the same linear memory.
export const engineBindings = {
  test: /\/packages\/engine\/src\/generated\/(?:bindings\/)?[a-z-]+\.js$/,
  name: 'engine',
  // Generated inline imports must stay with their Wasm bindings. If they
  // move into Studio, the two modules can wait on each other at startup.
  includeDependenciesRecursively: true,
  priority: 10,
};

// The boot module must be able to run before any dependency awaits Wasm.
export const audioStartup = {
  test: /\/apps\/studio\/src\/audio\/prepare-wasm\.ts$/,
  name: 'prepare-wasm',
  includeDependenciesRecursively: true,
  priority: 20,
};

// Start the two static requests during head parsing. A preload hint can
// download both files twice in WebKit. Hand off these exact promises instead.
function downloadScript(engine: string, mixer: string) {
  // Attach rejection handlers immediately. The engine can retry a failed
  // fetch and the audio backend reports the original mixer error on startup.
  return `<script data-wubl-wasm>
if (location.pathname !== '/app') {
  const engine = fetch(${JSON.stringify('./' + engine)});
  const useMixer = !window.wublAudio && innerWidth >= ${MIN_W} && innerHeight >= ${MIN_H};
  const mixer = useMixer ? fetch(${JSON.stringify('./' + mixer)}) : undefined;
  document.currentScript.downloads = { engine, mixer };
  Promise.allSettled([engine, mixer]);
}
</script>`;
}

// Use wasm-bindgen's streaming initializer in the page and module workers.
// The worklet accepts a precompiled module and never needs this loader.
export function rustModules(): Plugin {
  return {
    name: 'wubl-rust',
    enforce: 'pre',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        if (!bundle) return;
        const files = Object.values(bundle);
        const startup = files.find(c => c.type === 'chunk' && c.name === audioStartup.name);
        if (!startup) return;
        const asset = (name: string) => files.find(c => c.type === 'asset' && c.names.includes(name))?.fileName;
        const engine = asset('engine_bg.wasm');
        const mixer = asset('mixer.wasm');
        if (!engine || !mixer) throw new Error('Missing Studio startup Wasm files');
        // The async script and main's static import share one evaluation.
        // Start after the path correction, even when served from /app/.
        const tag = `<script type="module" crossorigin async src="./${startup.fileName}"></script>`;
        return html.replace('<!-- prepare-wasm -->', downloadScript(engine, mixer) + '\n' + tag);
      },
    },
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
