import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';
import { audioStartup, engineBindings, rustModules } from './wasm.ts';

export default defineConfig({
  base: './',
  plugins: [rustModules(), svelte()],
  worker: { format: 'es', plugins: () => [rustModules()] },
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
