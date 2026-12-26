import { fileURLToPath } from 'node:url';

// Keep Vite out of the host dependency graph. These are the fields we use
// from its resolved graph and emitted chunks, for Studio and its workers.
interface BundleContext {
  getModuleInfo(id: string): {
    importedIds: readonly string[];
    dynamicallyImportedIds: readonly string[];
  } | null;
}

interface Chunk {
  type: 'chunk';
  isEntry: boolean;
  facadeModuleId: string | null;
  modules: object;
}

const slash = (path: string) => path.replaceAll('\\', '/');
const checkout = slash(fileURLToPath(new URL('../../', import.meta.resolve('@sandwichfarm/flow'))));
const adapters = /(?:^|\/)(?:packages|@wubl)\/(?:host|device|protocol|conformance|cli)\/(?:src|test)\//;

function binding(id: string) {
  const file = slash(id).replace(/^\0/, '');
  return file.startsWith(checkout) || /(?:^|\/)(?:@sandwichfarm|vendor)\/flow(?:\/|$)/.test(file);
}

function checkModule(id: string, context: BundleContext) {
  if (binding(id) || adapters.test(slash(id))) return;
  const info = context.getModuleInfo(id);
  // Rolldown synthesizes this import-free runtime after the module graph.
  if (!info && id === '\0rolldown/runtime.js') return;
  if (!info) throw new Error('Missing emitted module information for ' + id);
  const edge = info.importedIds.find(binding) ?? info.dynamicallyImportedIds.find(binding);
  if (edge) throw new Error('Use a Wubl package for FLOW. ' + id + ' imports ' + edge);
}

/** Source names can hide an alias. Enforce ownership on the actual emitted
 * modules, including async chunks, and reject a raw binding as a worker entry. */
export function packageBoundary() {
  return {
    name: 'wubl-package-boundary',
    apply: 'build' as const,
    generateBundle(this: BundleContext, _options: object, bundle: Record<string, Chunk | { type: 'asset' }>) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        if (chunk.isEntry && chunk.facadeModuleId && binding(chunk.facadeModuleId)) {
          throw new Error('Use a Wubl package for FLOW. Invalid entry ' + chunk.facadeModuleId);
        }
        for (const id of Object.keys(chunk.modules)) checkModule(id, this);
      }
    },
  };
}
