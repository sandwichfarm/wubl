const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync, statSync, existsSync } = require('node:fs');
const { keystore } = require('../keystore.cjs');

const PK = 'a'.repeat(64);
const SK = 'b'.repeat(64);
const KEY = Buffer.alloc(32, 7).toString('base64');

function fakeSafe({ available = true, backend = 'gnome_libsecret' } = {}) {
  return {
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: () => backend,
    encryptString: s => Buffer.from('sealed:' + Buffer.from(s).toString('base64')),
    decryptString: b => Buffer.from(b.toString().replace(/^sealed:/, ''), 'base64').toString(),
  };
}

function setup(t, safe, platform) {
  const root = mkdtempSync(join(tmpdir(), 'wubl keys '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'keystore'), legacyDir = join(root, 'nostr-keys');
  return { dir, legacyDir, keys: keystore({ dir, legacyDir }, safe, platform) };
}

/** A nostr key as the app wrote it before the vault held it. */
function oldKey(legacyDir, safe, pubkey = PK, secret = SK) {
  mkdirSync(legacyDir, { recursive: true });
  writeFileSync(join(legacyDir, pubkey), safe.encryptString(secret), { mode: 0o600 });
}

test('seals, reopens and removes the vault key in a 0600 file', t => {
  const { dir, keys } = setup(t, fakeSafe(), 'darwin');
  assert.equal(keys.available(), true);
  assert.equal(keys.open(), null, 'none kept yet');
  keys.save(KEY);
  const file = join(dir, 'vault-key');
  // Windows has no POSIX modes (a file reads back as 0666); DPAPI and the user's profile ACL protect it there.
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!readFileSync(file).toString().includes(KEY), 'the key is not written in plain text');
  assert.deepEqual(readdirSync(dir), ['vault-key'], 'no temporary file is left behind');
  assert.equal(keys.open(), KEY);
  keys.remove();
  assert.equal(existsSync(file), false);
  assert.equal(keys.open(), null);
});

test('saving again replaces the key', t => {
  const { keys } = setup(t, fakeSafe(), 'darwin');
  const other = Buffer.alloc(32, 9).toString('base64');
  keys.save(KEY);
  keys.save(other);
  assert.equal(keys.open(), other);
});

test('unavailable encryption refuses to save or open', t => {
  const { keys } = setup(t, fakeSafe({ available: false }), 'darwin');
  assert.equal(keys.available(), false);
  assert.throws(() => keys.save(KEY), /No system keystore/);
  const { keys: had, dir } = setup(t, fakeSafe(), 'darwin');
  had.save(KEY);
  const gone = keystore({ dir, legacyDir: dir }, fakeSafe({ available: false }), 'darwin');
  assert.throws(() => gone.open(), /No system keystore/, 'a kept key is not reported as missing');
});

test('linux basic_text is not a keystore', t => {
  const { keys } = setup(t, fakeSafe({ backend: 'basic_text' }), 'linux');
  assert.equal(keys.available(), false);
  assert.throws(() => keys.save(KEY), /No system keystore/);
  const other = setup(t, fakeSafe({ backend: 'basic_text' }), 'darwin').keys;
  assert.equal(other.available(), true, 'the backend check only applies on linux');
});

test('rejects anything that is not a 32-byte key', t => {
  const { keys } = setup(t, fakeSafe(), 'darwin');
  for (const bad of ['', 'short', SK, KEY + 'A', 42, null, { key: KEY }]) assert.throws(() => keys.save(bad), /Invalid key/);
});

test('a corrupt key file is an error, not a missing key', t => {
  const safe = fakeSafe();
  const { dir, keys } = setup(t, safe, 'darwin');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'vault-key'), safe.encryptString('not a key'));
  assert.throws(() => keys.open(), /Corrupt key file/);
});

test('nostr keys kept before the vault can be opened and removed, not written', t => {
  const safe = fakeSafe();
  const { legacyDir, keys } = setup(t, safe, 'darwin');
  assert.equal(keys.legacy.open(PK), null);
  oldKey(legacyDir, safe);
  assert.equal(keys.legacy.open(PK), SK);
  assert.equal(keys.legacy.save, undefined);
  keys.legacy.remove(PK);
  assert.equal(existsSync(join(legacyDir, PK)), false);
  assert.equal(keys.legacy.open(PK), null);
});

test('old nostr keys: malformed pubkeys are refused (no path traversal)', t => {
  const { keys } = setup(t, fakeSafe(), 'darwin');
  assert.throws(() => keys.legacy.open('../x'), /Invalid pubkey/);
  assert.throws(() => keys.legacy.open('A'.repeat(64)), /Invalid pubkey/);
  assert.throws(() => keys.legacy.remove('../../vault-key'), /Invalid pubkey/);
});

test('a failed availability probe keeps an inaccessible legacy record distinct from a missing one', t => {
  const safe = fakeSafe();
  const { keys, legacyDir } = setup(t, safe, 'linux');
  oldKey(legacyDir, safe, PK, 'not a legacy key');
  assert.throws(() => keys.legacy.open(PK), /Corrupt key file/);
  safe.isEncryptionAvailable = () => { throw Error('OS store unavailable'); };
  assert.equal(keys.available(), false);
  assert.throws(() => keys.legacy.open(PK), /No system keystore/);
  assert.equal(keys.legacy.open('c'.repeat(64)), null);
  keys.legacy.remove(PK);
  assert.equal(keys.legacy.open(PK), null);
});
