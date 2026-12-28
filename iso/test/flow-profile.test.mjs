import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { flowProfile, installFlowProfile } from '../flow-profile.mjs';

const port = 31415;
const db = `IndexedDB/http_127.0.0.1_${port}.indexeddb.leveldb`;
const bytes = text => Buffer.from(text).toString('base64');
const seed = {
  port,
  files: { CURRENT: bytes('MANIFEST-000001\n'), 'MANIFEST-000001': bytes('manifest'), '000003.log': bytes('song') },
};

function empty(t) {
  const temp = mkdtempSync(join(tmpdir(), 'flow-profile-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  return temp;
}

test('copy only the one partition journal and manifest, never browser settings or diagnostic logs', t => {
  const root = empty(t);
  installFlowProfile(root, seed);
  writeFileSync(join(root, 'Cookies'), 'private');
  writeFileSync(join(root, db, 'LOG'), 'diagnostics');
  writeFileSync(join(root, db, 'LOCK'), 'lock');
  writeFileSync(join(root, db, 'LOG.old'), 'old diagnostics');
  assert.deepEqual(flowProfile(root, port), seed);
  assert.throws(() => installFlowProfile(root, seed), /existing profile/);
  assert.equal(readFileSync(join(root, 'Cookies'), 'utf8'), 'private');
});

test('reject links and oversized journals in the synthetic partition', t => {
  const root = empty(t);
  installFlowProfile(root, seed);
  const external = join(root, 'Cookies');
  writeFileSync(external, 'private');
  symlinkSync(external, join(root, db, '000005.ldb'));
  assert.throws(() => flowProfile(root, port), /small regular/);
  const big = empty(t);
  installFlowProfile(big, seed);
  writeFileSync(join(big, db, '000006.sst'), Buffer.alloc(1024 * 1024 + 1));
  assert.throws(() => flowProfile(big, port), /small regular/);
});

test('only an empty directory may receive the synthetic project', t => {
  const root = empty(t);
  const destination = join(root, 'link');
  symlinkSync(empty(t), destination, 'dir');
  assert.throws(() => installFlowProfile(destination, seed), /empty profile directory/);
  const other = empty(t);
  installFlowProfile(other, seed);
  symlinkSync(join(other, 'IndexedDB'), join(root, 'IndexedDB'), 'dir');
  assert.throws(() => flowProfile(root, port), /blank partition/);
});

test('reject invalid port ranges and non-numeric or path-like values before reading or writing', t => {
  const root = empty(t);
  for (const invalid of [1023, 65536, 2000.5, '2000', '../']) {
    assert.throws(() => flowProfile(root, invalid), /invalid studio port/);
    assert.throws(() => installFlowProfile(root, { ...seed, port: invalid }), /invalid studio port/);
  }
  assert.deepEqual(readdirSync(root), []);
});

test('malformed, incomplete or excessive files cannot populate a profile', t => {
  const root = empty(t);
  for (const [files, message] of [
    [{ '../bad': '' }, /unexpected database filename/],
    [{ '000001.log': { length: 42 } }, /expected base64/],
    [{ '000001.log': 'invalid' }, /invalid database encoding/],
    [{ '000001.log': Buffer.alloc(1024 * 1024 + 1).toString('base64') }, /exceeds/],
    [Array(65).fill(''), /too many/],
    [{}, /invalid manifest name/],
    [{ CURRENT: bytes('../bad') }, /invalid manifest name/],
    [{ CURRENT: seed.files.CURRENT }, /missing database manifest/],
  ]) {
    assert.throws(() => installFlowProfile(root, { port, files }), message);
    assert.deepEqual(readdirSync(root), []);
  }
});

test('the disk builder stages only the port and single song database under wubl/profile', t => {
  const root = empty(t);
  const json = join(root, 'seed.json');
  const tree = join(root, 'data');
  const stage = () => spawnSync(process.execPath, ['iso/flow-profile.mjs', json, tree], { encoding: 'utf8' });
  writeFileSync(json, JSON.stringify(seed));
  const result = stage();
  assert.equal(result.status, 0, result.stderr);
  const profile = join(tree, 'wubl', 'profile');
  assert.equal(readFileSync(join(profile, 'studio-port'), 'utf8'), String(port));
  assert.deepEqual(flowProfile(profile, port), seed);
  assert.match(stage().stderr, /EEXIST/);
  writeFileSync(json, Buffer.alloc(2 * 1024 * 1024 + 1));
  assert.match(stage().stderr, /small fixture/);
  mkdirSync(join(root, 'empty'));
  assert.match(spawnSync(process.execPath, ['iso/flow-profile.mjs', join(root, 'empty'), tree], { encoding: 'utf8' }).stderr, /small fixture/);
});
