// Verify the Linux package from this workflow run before it becomes the live system.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assets, digest } from '../apps/desktop/asset-digest.mjs';
import { native } from '../apps/desktop/native.mjs';

const [artifact, output] = process.argv.slice(2);
const name = 'wubl-linux-x64';
const archive = `${name}.tar.gz`;
const file = join(artifact, archive);
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const manifest = json(join(artifact, 'manifest.json'));
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
assert.equal(manifest.revision, revision, 'Linux archive is from another revision');
assert.equal(manifest.platform, 'linux');
assert.equal(manifest.arch, 'x64');
assert.equal(manifest.archive, archive);
assert.equal(manifest.bytes, lstatSync(file).size, 'Linux archive size changed');
const sha256 = digest(file);
assert.equal(manifest.sha256, sha256, 'Linux archive digest changed');
assert.equal(readFileSync(`${file}.sha256`, 'utf8').trim(), `${sha256}  ${archive}`, 'Invalid Linux checksum file');

mkdirSync(output);
execFileSync('tar', ['-xzf', file, '-C', output]);
const bundle = join(output, name);
const resources = join(bundle, 'resources');
const studio = join(resources, 'app/studio');
const version = json(join(resources, 'app/package.json')).version;
assert.equal(version, json('apps/desktop/package.json').version, 'Linux package version mismatch');
for (const path of ['wubl', ...native.map(({ bin }) => `resources/${bin}`)]) {
  const stat = lstatSync(join(bundle, path));
  assert.ok(stat.isFile() && (stat.mode & 0o111), `Missing executable ${path}`);
}
const binaries = {};
for (const { key, bin } of native) {
  binaries[key] = digest(join(resources, bin));
  assert.equal(binaries[key], manifest[key], `Native ${bin} digest changed`);
}
assert.equal(assets(studio), manifest.studio, 'Studio asset digest changed');
assert.ok(lstatSync(join(studio, 'index.html')).isFile());
const wasm = readdirSync(studio, { recursive: true }).filter(path => path.endsWith('.wasm')).sort();
assert.ok(wasm.length, 'No Wasm in the packaged studio');
const modules = wasm.map(path => {
  const module = join(studio, path);
  assert.ok(WebAssembly.validate(readFileSync(module)), `Invalid Wasm asset ${path}`);
  return { path, sha256: digest(module) };
});

console.log(JSON.stringify({
  revision, version, archive, sha256, bytes: manifest.bytes, studio: manifest.studio,
  ...binaries, modules,
}, null, 2));
