import { existsSync } from 'node:fs';
import { lstat, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  javascriptMixer, javascriptRing, registerMixer, rustAreas, rustMixer, rustRender, rustStorage,
} from './mixer-edits.mjs';

const worklet = 'packages/worklet/src/';
const host = 'apps/studio/src/audio/backend.ts';
const rustSources = [
  ['rust/worklet/src/lib.rs', rustAreas],
  ['rust/worklet/src/pcm.rs', rustStorage],
  ['rust/worklet/src/render.rs', rustRender],
];

async function staged(root, name) {
  const path = join(root, name);
  if (await realpath(path) !== path || !(await lstat(path)).isFile()) {
    throw Error('Expected a regular staged file: ' + name);
  }
  return readFile(path, 'utf8');
}

async function edits(root) {
  const legacy = existsSync(join(root, worklet, 'pcm-rings.ts'));
  const jobs = [
    [host, registerMixer],
    [worklet + 'mixer.ts', legacy ? javascriptMixer : rustMixer],
    ...legacy ? [[worklet + 'pcm-rings.ts', javascriptRing]] : rustSources,
  ];
  const changes = [];
  for (const [file, edit] of jobs) changes.push([file, edit(await staged(root, file))]);
  for (const name of ['bench-format.mjs', 'bench-record.mjs', 'bench-port.mjs']) {
    if (existsSync(join(root, worklet, name))) throw Error('Web overlay already present');
    changes.push([worklet + name, await readFile(new URL(name, import.meta.url), 'utf8')]);
  }
  return changes;
}

// A plain, marked copy only. Replace files by rename, even if a staging tool
// hard-linked a source file. Resolve and verify every edit before writing.
export async function applyWebOverlay(buildRoot) {
  const root = await realpath(buildRoot);
  if (existsSync(join(root, '.git'))) throw Error('Refusing to edit a checkout');
  JSON.parse(await staged(root, '.flow-stage.json'));
  const changes = await edits(root);
  for (const [file, text] of changes) {
    const path = join(root, file);
    await writeFile(path + '.web-stage', text, { flag: 'wx' });
    await rename(path + '.web-stage', path);
  }
  return changes.map(([file]) => file);
}
