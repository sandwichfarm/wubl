const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { mkdtempSync, rmSync, readFileSync, statSync, existsSync } = require('node:fs');
const { keystore } = require('../keystore.cjs');

const PK = 'a'.repeat(64);
const SK = 'b'.repeat(64);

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
  const dir = join(root, 'nostr-keys');
  return { dir, keys: keystore(dir, safe, platform) };
}

test('seals, reopens and removes a key in a 0600 file', t => {
  const { dir, keys } = setup(t, fakeSafe(), 'darwin');
  assert.equal(keys.available(), true);
  keys.save(PK, SK);
  const file = join(dir, PK);
  // Windows has no POSIX modes (a file reads back as 0666); DPAPI and the user's profile ACL protect it there.
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!readFileSync(file).toString().includes(SK), 'the secret is not written in plain text');
  assert.equal(keys.open(PK), SK);
  keys.remove(PK);
  assert.equal(existsSync(file), false);
  assert.equal(keys.open(PK), null);
});

test('unavailable encryption refuses to save', t => {
  const { keys } = setup(t, fakeSafe({ available: false }), 'darwin');
  assert.equal(keys.available(), false);
  assert.throws(() => keys.save(PK, SK), /No system keystore/);
});

test("linux basic_text is not a keystore", t => {
  const { keys } = setup(t, fakeSafe({ backend: 'basic_text' }), 'linux');
  assert.equal(keys.available(), false);
  assert.throws(() => keys.save(PK, SK), /No system keystore/);
  const other = setup(t, fakeSafe({ backend: 'basic_text' }), 'darwin').keys;
  assert.equal(other.available(), true, 'the backend check only applies on linux');
});

test('rejects malformed pubkeys and secrets (no path traversal)', t => {
  const { keys } = setup(t, fakeSafe(), 'darwin');
  assert.throws(() => keys.save('../x', SK), /Invalid pubkey/);
  assert.throws(() => keys.open('A'.repeat(64)), /Invalid pubkey/);
  assert.throws(() => keys.save(PK, 'nsec1abc'), /Invalid secret/);
});
