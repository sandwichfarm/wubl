import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

// Facts on the page come from the source, never typed into the copy: the bundled modules from
// devices/*/package.json, agent parity from the studio's parity table, the version from the studio.
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const json = (p: string) => JSON.parse(readFileSync(join(root, p), 'utf8'));

function facts() {
  const roles: string[] = [];
  for (const d of readdirSync(join(root, 'devices'))) {
    try { const role = json(`devices/${d}/package.json`).wubl?.role; if (role) roles.push(role); } catch { /* not a module */ }
  }
  const parity = readFileSync(join(root, 'apps/studio/src/agent/parity.ts'), 'utf8');
  const version: string = json('apps/studio/package.json').version;
  return {
    version,
    modules: roles.length,
    instruments: roles.filter((r) => r === 'instrument').length,
    effects: roles.filter((r) => r === 'effect').length,
    actions: (parity.match(/\{ area: '/g) ?? []).length,
    tools: (parity.match(/ tool: '/g) ?? []).length,
  };
}

function factsPlugin(): Plugin {
  const f = facts();
  return {
    name: 'wubl-facts',
    config: () => ({ define: { __FACTS__: JSON.stringify(f) } }),
    transformIndexHtml: (html) => html.replace(/%(VERSION|MODULES|INSTRUMENTS|EFFECTS|ACTIONS|TOOLS)%/g, (_, k: string) => String(f[k.toLowerCase() as keyof typeof f])),
  };
}

export default defineConfig({
  base: '/',
  plugins: [factsPlugin()],
  server: { port: 4318, strictPort: true },
  build: { target: 'es2022', assetsInlineLimit: 0 },
});
