import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { guestModules } from '../build.mjs';

const sources = join(import.meta.dirname, '..');
const sdk = join('vendor', 'flow', 'crates', 'flow-guest');

function build(root) {
  const cwd = join(root, 'flow-guests');
  for (const name of ['Cargo.toml', 'Cargo.lock', 'build.mjs', 'acid', 'saturate', 'device']) {
    cpSync(join(sources, name), join(cwd, name), { recursive: true });
  }
  for (const name of ['Cargo.toml', 'src']) {
    cpSync(join(sources, '..', sdk, name), join(root, sdk, name), { recursive: true });
  }
  execFileSync(process.execPath, ['build.mjs'], { cwd, stdio: 'pipe' });
  return guestModules.map(([, name]) => {
    const bytes = readFileSync(join(cwd, 'dist', name));
    for (const path of [root, homedir()]) assert.equal(bytes.includes(path), false, name);
    return bytes;
  });
}

test('clean checkouts at different paths produce the same release bytes', () => {
  const temp = mkdtempSync(join(tmpdir(), 'wubl-flow-'));
  try {
    const first = build(join(temp, 'one'));
    const second = build(join(temp, 'a different path', 'two'));
    for (const [i, [, name]] of guestModules.entries()) assert.ok(first[i].equals(second[i]), name);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
