import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { assets, digest } from '../../apps/desktop/asset-digest.mjs';

const name = 'wubl-linux-x64';
const archive = `${name}.tar.gz`;
const version = JSON.parse(readFileSync('apps/desktop/package.json', 'utf8')).version;
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const emptyModule = Buffer.from('0061736d01000000', 'hex');

function fixture(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'wubl live '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const resources = join(dir, name, 'resources');
  const studio = join(resources, 'app/studio');
  mkdirSync(join(studio, 'assets'), { recursive: true });
  writeFileSync(join(resources, 'app/package.json'), JSON.stringify({ version: options.version ?? version }));
  if (!options.missingIndex) writeFileSync(join(studio, 'index.html'), 'test');
  if (!options.missingWasm) writeFileSync(join(studio, 'assets/core.wasm'), options.wasm ?? emptyModule);
  const audio = join(resources, 'wubl-audio');
  const relay = join(resources, 'wubl-relay');
  const verifier = join(resources, 'wubl-verify');
  for (const file of [join(dir, name, 'wubl'), audio, relay, verifier]) {
    if (options.missingApp && basename(file) === 'wubl') continue;
    writeFileSync(file, basename(file), { mode: 0o755 });
  }
  if (options.nonExecutable) chmodSync(relay, 0o644);
  const file = join(dir, archive);
  execFileSync('tar', ['-czf', file, '-C', dir, name]);
  const sha256 = digest(file);
  const manifest = {
    revision, platform: 'linux', arch: 'x64', archive, bytes: statSync(file).size, sha256,
    helper: digest(audio), relay: digest(relay), verifier: digest(verifier), studio: assets(studio), ...options.fields,
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
  writeFileSync(`${file}.sha256`, `${options.checksum ?? sha256}  ${archive}\n`);
  const output = join(dir, 'unpacked');
  const result = spawnSync(process.execPath, ['iso/check-bundle.mjs', dir, output], { encoding: 'utf8' });
  return { ...result, manifest, output };
}

test('the verified payload and report identify the exact Linux desktop and Wasm assets', t => {
  const { status, stderr, stdout, manifest, output } = fixture(t);
  assert.equal(status, 0, stderr);
  const { platform, arch, ...evidence } = manifest;
  assert.deepEqual(JSON.parse(stdout), {
    ...evidence, version,
    modules: [{ path: 'assets/core.wasm', sha256: digest(join(output, name, 'resources/app/studio/assets/core.wasm')) }],
  });
});

for (const [description, options, expected] of [
  ['different commit', { fields: { revision: '0'.repeat(40) } }, /another revision/],
  ['wrong platform', { fields: { platform: 'darwin' } }, /darwin/],
  ['wrong architecture', { fields: { arch: 'arm64' } }, /arm64/],
  ['wrong archive', { fields: { archive: 'other.tar.gz' } }, /other\.tar\.gz/],
  ['wrong size', { fields: { bytes: 0 } }, /size changed/],
  ['changed archive', { fields: { sha256: 'bad' } }, /archive digest changed/],
  ['wrong checksum', { checksum: 'bad' }, /Invalid Linux checksum/],
  ['wrong version', { version: '0.0.0-invalid' }, /version mismatch/],
  ['missing desktop', { missingApp: true }, /ENOENT.*wubl'/],
  ['non-executable relay', { nonExecutable: true }, /Missing executable resources\/wubl-relay/],
  ['changed audio', { fields: { helper: 'bad' } }, /audio digest changed/],
  ['changed relay', { fields: { relay: 'bad' } }, /relay digest changed/],
  ['changed verifier', { fields: { verifier: 'bad' } }, /verify digest changed/],
  ['changed studio', { fields: { studio: 'bad' } }, /Studio asset digest changed/],
  ['missing studio entry point', { missingIndex: true }, /ENOENT.*index\.html/],
  ['missing Wasm', { missingWasm: true }, /No Wasm/],
  ['invalid Wasm', { wasm: 'invalid' }, /Invalid Wasm/],
]) {
  test(`rejects ${description}`, t => {
    const result = fixture(t, options);
    assert.equal(result.status, 1);
    assert.match(result.stderr, expected);
  });
}
