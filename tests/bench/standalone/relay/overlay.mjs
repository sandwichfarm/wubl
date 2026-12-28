// Patch only the disposable copy used for both sides of the route comparison.
import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { copyFile, lstat, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { marker } from '../stage-copy.mjs';

const mount = 'packages/host/src/flow-mount.ts';
const bridge = 'packages/host/src/benchmark-relay.ts';

async function readOriginal(path) {
  const stat = await lstat(path);
  assert.ok(stat.isFile() && stat.nlink === 1 && await realpath(path) === path, 'Expected a private staging file');
  return readFile(path, 'utf8');
}

function patch(source) {
  const changes = [
    ['let attached = false;', 'let relay: ReturnType<typeof relayPort>;\n  let attached = false;'],
    ['transport.bindFlow({', 'if (frame) relay = relayPort(port, events.revoked, transport.remote);\n      transport.bindFlow({'],
    ['description, port, native', 'description, port: relay?.port ?? port, native'],
    ['renderer?.dispose(); binding.dispose();', 'relay?.close(); renderer?.dispose(); binding.dispose();'],
  ];
  for (const [needle, replacement] of changes) {
    assert.equal(source.split(needle).length, 2, 'Unexpected host mount source at ' + needle);
    source = source.replace(needle, replacement);
  }
  return "import { relayPort } from './benchmark-relay.ts';\n" + source;
}

export async function applyRelayOverlay(buildRoot) {
  const root = resolve(buildRoot);
  assert.ok(!(await readdir(root)).includes('.git'), 'Refusing a checkout');
  const receipt = JSON.parse(await readOriginal(join(root, marker)));
  assert.equal(receipt.arm, 'I');
  assert.equal(receipt.phase, 'copied');
  assert.match(receipt.revision, /^[a-f0-9]{40}$/);
  const target = join(root, mount);
  const source = patch(await readOriginal(target));
  await copyFile(new URL('./bridge.ts', import.meta.url), join(root, bridge), constants.COPYFILE_EXCL);
  await writeFile(target, source);
  return [mount, bridge];
}
