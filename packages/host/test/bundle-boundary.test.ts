import { resolve } from 'node:path';
import { build, type Plugin } from 'vite';
import { expect, it } from 'vitest';
import { packageBoundary } from '@wubl/host/build';

const app = resolve('apps/studio/src/consumer.ts');
const adapter = resolve('packages/host/src/authoring.ts');
const peer = resolve('vendor/flow/web/src/strict.ts');

async function bundle(entry: string, imports: string) {
  const modules = new Map([
    [app, imports], [adapter, "export { read } from 'hidden';"], [peer, 'export const read = () => 1;'],
  ]);
  const fixture: Plugin = {
    name: 'fixture',
    enforce: 'pre',
    resolveId(id) {
      if (id === 'hidden') return peer;
      if (id === 'adapter') return adapter;
      if (modules.has(id)) return id;
    },
    load(id) { return modules.get(id); },
  };
  await build({
    configFile: false, publicDir: false, logLevel: 'silent', plugins: [fixture, packageBoundary()],
    build: { write: false, rolldownOptions: { input: entry } },
  });
}

it('allows a Wubl adapter to own the resolved dependency', async () => {
  await expect(bundle(app, "import { read } from 'adapter'; globalThis.result = read();")).resolves.toBeUndefined();
});

it('rejects direct entries and disguised static and dynamic import edges in emitted chunks', async () => {
  await expect(bundle(peer, '')).rejects.toThrow('Invalid entry');
  await expect(bundle(app, "import { read } from 'hidden'; globalThis.result = read();")).rejects.toThrow('Use a Wubl package');
  await expect(bundle(app, "globalThis.result = import('hidden');")).rejects.toThrow('Use a Wubl package');
});

it('checks symlinked, installed and Windows module ids and fails closed on missing information', () => {
  const entry = { type: 'chunk' as const, isEntry: true, facadeModuleId: app, modules: { [app]: {} } };
  const emit = packageBoundary().generateBundle;
  const runtime = { ...entry, modules: { ['\0rolldown/runtime.js']: {} } };
  expect(() => emit.call({ getModuleInfo: () => null }, {}, { runtime })).not.toThrow();
  expect(() => emit.call({ getModuleInfo: () => null }, {}, { entry })).toThrow('Missing emitted');
  const ids = [new URL(import.meta.resolve('@sandwichfarm/flow')).pathname, 'C:\\build\\node_modules\\@sandwichfarm\\flow\\web\\src\\index.ts'];
  for (const id of ids) {
    const graph = { getModuleInfo: () => ({ importedIds: [], dynamicallyImportedIds: [id] }) };
    expect(() => emit.call(graph, {}, { css: { type: 'asset' }, entry })).toThrow('Use a Wubl package');
  }
});
