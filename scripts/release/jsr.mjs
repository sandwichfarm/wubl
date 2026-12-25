// Prepare a complete Deno workspace under .release without editing the development manifests.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IDS, ROOT, denoManifest, dir } from './packages.mjs';
import { stageSources } from './sources.mjs';

const workspace = join(ROOT, '.release/jsr');
rmSync(workspace, { recursive: true, force: true });
mkdirSync(workspace, { recursive: true });
cpSync(join(ROOT, 'deno.json'), join(workspace, 'deno.json'));

for (const id of IDS) {
  const out = join(workspace, 'packages', id);
  const { pkg, extraFiles } = stageSources(id, out);
  const deno = denoManifest(id);
  deno.publish.include.push(...extraFiles);
  writeFileSync(join(out, 'deno.json'), JSON.stringify(deno, null, 2) + '\n');
  writeFileSync(join(out, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  for (const file of ['README.md', ...Object.values(pkg.bin ?? {})]) {
    const source = join(dir(id), file);
    if (existsSync(source)) cpSync(source, join(out, file));
  }
  console.log(`staged ${deno.name}@${deno.version} → .release/jsr/packages/${id}`);
}
