import { svelte } from '@sveltejs/vite-plugin-svelte';
import { isWorkbenchAsset, packageBoundary } from '@wubl/host/build';
import { defineConfig, type Plugin } from 'vite';
import { audioStartup, engineBindings, rustModules } from './wasm.ts';

/** A first Workbench audition must still work when the connection drops after Studio loads. */
const offlineWorkbench: Plugin = {
  name: 'wubl-offline-workbench',
  apply: 'build',
  transformIndexHtml(_html, { bundle }) {
    return Object.values(bundle ?? {}).flatMap(chunk => {
      if (chunk.type !== 'chunk' || !isWorkbenchAsset(chunk.facadeModuleId)) return [];
      return [{ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: './' + chunk.fileName } }];
    });
  },
};

export default defineConfig({
  base: './',
  plugins: [rustModules(), svelte(), offlineWorkbench, packageBoundary()],
  worker: { format: 'es', plugins: () => [rustModules(), packageBoundary()] },
  server: { port: 4317, strictPort: true },
  build: {
    target: 'es2022',
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Keep the registry independent and combine only modules already
          // needed at startup. Other views and libraries still load on demand.
          groups: [
            engineBindings, audioStartup,
            { name: 'devices', test: /\/apps\/studio\/src\/generated\/devices\.ts$/, priority: 5 },
            { name: 'libraries', tags: ['$initial'], test: /\/node_modules\//, priority: 3 },
            { name: 'shared', tags: ['$initial'], minShareCount: 2 },
          ],
        },
      },
    },
  },
});
