// The account journeys build with test-only hooks. They must use private Vite
// output and their own source maps, even when an asset has the same URL.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { browserCoverage } from './web-map.mjs';

// The full Nostr journey measures upload rates and signer deadlines in the
// required uninstrumented suite. Preserve those timing assertions there.
export const fixtureNames = [
  'profile', 'feed', 'licensing', 'publish-audio', 'discovery-world', 'discover-previews', 'viewport', 'hashtree',
];

export function prepareFixtures(root, sandbox) {
  // The unmodified tests write to node_modules/.e2e-dist-*. Do not symlink
  // that directory wholesale or the output would land in the checkout.
  const modules = 'apps/studio/node_modules';
  mkdirSync(join(sandbox, modules));
  for (const name of readdirSync(join(root, modules))) {
    if (name.startsWith('.') && name !== '.bin') continue;
    symlinkSync(join(root, modules, name), join(sandbox, modules, name), 'junction');
  }
  for (const file of ['tsconfig.base.json', 'apps/studio/tsconfig.json', 'apps/studio/index.html', 'apps/studio/wasm.ts']) {
    copyFileSync(join(root, file), join(sandbox, file));
  }
  const studio = join(sandbox, 'apps/studio');
  copyFileSync(join(root, 'apps/studio/vite.config.ts'), join(studio, 'original.ts'));
  writeFileSync(join(studio, 'vite.config.ts'), [
    "import original from './original.ts';",
    "export default { ...original, build: { ...original.build, sourcemap: 'hidden', minify: false } };",
  ].join('\n'));
}

function directoryOf(sandbox, name, port) {
  const special = { 'discovery-world': '-discovery', 'discover-previews': '-discover-previews-' + port, viewport: '' };
  const suffix = special[name] ?? '-' + name;
  return realpathSync(join(sandbox, 'apps/studio/node_modules/.e2e-dist' + suffix));
}

export function fixtureTarget({ sandbox, name, port, groups, guests }) {
  const directory = directoryOf(sandbox, name, port);
  const digest = createHash('sha256');
  const files = readdirSync(directory, { recursive: true }).filter(file => /\.js(\.map)?$/.test(file)).sort();
  assert(files.some(file => file.endsWith('.js.map')), 'Missing fixture source maps for ' + name);
  for (const file of files) {
    const bytes = readFileSync(join(directory, file));
    digest.update(JSON.stringify([file, bytes.length])).update(bytes);
  }
  const id = digest.digest('hex');
  if (!groups.has(id)) groups.set(id, { directory, hashes: new Map(), collected: new Map(), guests });
  return groups.get(id);
}

export async function fixtureMap(root, sources, groups) {
  if (!groups.size) return;
  const map = createCoverageMap();
  for (const { directory, collected } of groups.values()) {
    const profiles = [{ realm: 'page', result: [...collected.values()] }];
    const { browser } = await browserCoverage({ directory, profiles, root, sources });
    assert(browser.getCoverageSummary().lines.covered, 'No mapped application lines in the account fixture');
    map.merge(browser);
  }
  return map;
}
