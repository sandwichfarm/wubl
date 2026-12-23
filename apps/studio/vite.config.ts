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
    rolldownOptions: { output: { codeSplitting: { groups: [engineBindings, audioStartup] } } },
  },
});
