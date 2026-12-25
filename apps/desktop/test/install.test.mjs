import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installBundle } from '../install-bundle.mjs';
import { native } from '../native.mjs';

const windows = process.platform === 'win32';
const name = windows ? 'wubl.exe' : 'wubl';
const read = file => readFileSync(file, 'utf8');
const program = (file, contents) => writeFileSync(file, contents, { mode: 0o755 });

test('build and install agree on the native names with a shared Cargo target directory', () => {
  const moduleUrl = new URL('../native.mjs', import.meta.url);
  const target = join(tmpdir(), 'shared cargo target');
  // Resolve names in isolated processes so platform overrides never reach the test runner.
  const script = `
    Object.defineProperty(process, 'platform', { value: process.argv[1] });
    const { native } = await import(process.argv[2]);
    process.stdout.write(JSON.stringify(native));
  `;
  for (const platform of ['win32', 'linux', 'darwin']) {
    const args = ['--input-type=module', '--eval', script, platform, moduleUrl.href];
    const bytes = execFileSync(process.execPath, args, { env: { ...process.env, CARGO_TARGET_DIR: target } });
    const binaries = JSON.parse(bytes.toString());
    const names = ['wubl-audio', 'wubl-relay', 'wubl-verify'].map(bin => platform === 'win32' ? bin + '.exe' : bin);
    assert.deepEqual(binaries.map(bin => bin.filename), names);
    assert.deepEqual(binaries.map(bin => bin.compiled), names.map(name => join(target, 'release', name)));
  }
});

function fixture(t) {
  const parent = mkdtempSync(join(tmpdir(), 'wubl install '));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const dir = join(parent, 'local build'), destination = join(parent, 'wubl');
  const resources = join(dir, 'resources'), executable = join(dir, name);
  const paths = { dir, resources, executable, platform: windows ? 'windows' : 'linux' };
  const publish = launcher => installBundle(paths, destination, launcher);
  const staging = join(parent, '.wubl-install.noindex');
  const installed = join(destination, name), marker = join(destination, 'existing');
  mkdirSync(resources, { recursive: true });
  program(executable, 'upgrade');
  for (const { filename } of native) program(join(resources, filename), filename);
  // A pre-port installation has no Rust verification or relay executable.
  mkdirSync(destination);
  program(installed, 'previous');
  writeFileSync(marker, 'keep');
  function unchanged() {
    assert.equal(read(installed), 'previous');
    assert.equal(read(marker), 'keep');
    assert.equal(existsSync(staging), false);
  }
  return { paths, destination, installed, marker, staging, unchanged, publish };
}

test('every helper is required before replacing an older app', t => {
  const { paths, publish, unchanged } = fixture(t);
  const launch = t.mock.fn();
  for (const { filename } of native) {
    const file = join(paths.resources, filename);
    const reject = expected => {
      assert.throws(() => publish(launch), expected);
      assert.equal(launch.mock.callCount(), 0);
      unchanged();
    };
    rmSync(file);
    reject(/Incomplete desktop build/);
    program(file, '');
    reject(/Incomplete desktop build/);
    rmSync(file);
    mkdirSync(file);
    reject(/Incomplete desktop build/);
    rmSync(file, { recursive: true });
    if (!windows) {
      symlinkSync('../' + name, file);
      reject(/Incomplete desktop build/);
      rmSync(file);
      program(file, filename);
      chmodSync(file, 0o644);
      reject({ code: 'EACCES' });
      rmSync(file);
    }
    program(file, filename);
  }
});

test('a complete upgrade and reinstall both publish the new app before its launcher', t => {
  const { destination, publish, installed, marker, staging } = fixture(t);
  const launch = t.mock.fn(path => {
    assert.equal(path, destination);
    assert.equal(read(installed), 'upgrade');
    for (const { filename } of native) assert.equal(read(join(path, 'resources', filename)), filename);
  });
  publish(launch);
  assert.equal(existsSync(marker), false);
  publish(launch);
  assert.equal(launch.mock.callCount(), 2);
  assert.equal(existsSync(staging), false);
});

test('failure to publish a launcher restores the previous installation', t => {
  const { publish, unchanged } = fixture(t);
  const failed = () => { throw new Error('launcher unavailable'); };
  assert.throws(() => publish(failed), /launcher unavailable/);
  unchanged();
});

test('a failed first install removes the new app and its staging directory', t => {
  const { destination, staging, publish } = fixture(t);
  rmSync(destination, { recursive: true });
  assert.throws(() => publish(() => { throw new Error('shortcut failed'); }), /shortcut failed/);
  assert.equal(existsSync(destination), false);
  assert.equal(existsSync(staging), false);
});

test('a missing build or a file in place of the old app stops installation', t => {
  const { destination, paths, staging, publish, unchanged } = fixture(t);
  const launch = t.mock.fn();
  rmSync(paths.executable);
  assert.throws(() => publish(launch), /Build not found/);
  unchanged();
  program(paths.executable, 'upgrade');
  rmSync(destination, { recursive: true });
  writeFileSync(destination, 'file');
  assert.throws(() => publish(launch), /Expected an app directory/);
  assert.equal(read(destination), 'file');
  assert.equal(existsSync(staging), false);
  assert.equal(launch.mock.callCount(), 0);
});

if (!windows) {
  test('an unlaunchable source leaves the installed executable intact', t => {
    const { paths, publish, unchanged } = fixture(t);
    chmodSync(paths.executable, 0o644);
    assert.throws(() => publish(t.mock.fn()), { code: 'EACCES' });
    unchanged();
  });
}

if (process.platform === 'darwin') {
  test('a macOS staging signature failure leaves the existing installation intact', t => {
    const { paths, publish, unchanged } = fixture(t);
    paths.platform = 'macos';
    paths.appBundle = paths.dir;
    assert.throws(() => publish(t.mock.fn()), /codesign/);
    unchanged();
  });
}
