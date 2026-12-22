import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { copyAudioSource } from './audio-source.mjs';

function crate(source, body) {
  mkdirSync(join(source, 'src'), { recursive: true });
  writeFileSync(join(source, 'Cargo.toml'), body);
  writeFileSync(join(source, 'src/lib.rs'), 'pub const RINGS: usize = 73;');
  mkdirSync(join(source, 'target'));
}

for (const shared of [false, true]) {
  test('private fixture preserves the ' + (shared ? 'shared mixer path' : 'standalone helper'), t => {
    const root = mkdtempSync(join(tmpdir(), 'wubl-private-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const source = join(root, 'input/apps/desktop/audio');
    const dependency = '../../../rust/mixer';
    const manifest = shared ? 'wubl-mixer = { path = "' + dependency + '" }' : '[dependencies]';
    crate(source, manifest);
    writeFileSync(join(source, 'Cargo.lock'), 'locked');
    if (shared) crate(resolve(source, dependency), '[package]');
    const work = copyAudioSource(source, join(root, 'output'));
    const mixer = resolve(work, dependency);
    assert.equal(readFileSync(join(work, 'Cargo.toml'), 'utf8'), manifest);
    assert.equal(readFileSync(join(work, 'Cargo.lock'), 'utf8'), 'locked');
    assert.equal(existsSync(join(work, 'target')), false);
    assert.equal(existsSync(join(mixer, 'src/lib.rs')), shared);
    assert.equal(existsSync(join(mixer, 'Cargo.toml')), shared);
    assert.equal(existsSync(join(mixer, 'target')), false);
    writeFileSync(join(work, 'src/lib.rs'), 'instrumented');
    assert.match(readFileSync(join(source, 'src/lib.rs'), 'utf8'), /RINGS/);
  });
}
