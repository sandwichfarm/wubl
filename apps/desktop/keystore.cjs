// The system keystore, the main process's part. Every secret the studio keeps (API keys, the ChatGPT sign-in, sound
// provider keys, a nostr key) is sealed by the studio under one 256-bit vault key. That key is sealed here by the OS
// keystore (Electron safeStorage: Keychain, DPAPI or libsecret) and written to <dir>/vault-key with mode 0600, so no
// passphrase is needed. Linux's 'basic_text' backend is a hard-coded password, not a keystore, so it counts as
// unavailable and the studio falls back to a passphrase for the same vault key.
//
// `legacy` is where nostr keys were kept before, one sealed file per pubkey (<legacyDir>/<pubkey>): they can still be
// opened and removed, so the studio can move them under the vault key, but no new ones are written.
const { mkdirSync, writeFileSync, readFileSync, renameSync, rmSync, chmodSync, existsSync } = require('node:fs');
const { join } = require('node:path');

const HEX64 = /^[0-9a-f]{64}$/;
/** 32 bytes in base64. */
const KEY = /^[A-Za-z0-9+/]{43}=$/;

function keystore({ dir, legacyDir }, safeStorage, platform = process.platform) {
  const available = () => {
    try {
      if (!safeStorage.isEncryptionAvailable()) return false;
      if (platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text') return false;
      return true;
    } catch { return false; }
  };
  const file = join(dir, 'vault-key');
  const legacyFile = pubkey => {
    if (typeof pubkey !== 'string' || !HEX64.test(pubkey)) throw new Error('Invalid pubkey');
    return join(legacyDir, pubkey);
  };
  return {
    available,
    /** Keep the vault key (32 bytes, base64). Written atomically, so a crash cannot leave half a key. */
    save(key) {
      if (typeof key !== 'string' || !KEY.test(key)) throw new Error('Invalid key');
      if (!available()) throw new Error('No system keystore');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmp, safeStorage.encryptString(key), { mode: 0o600 });
      chmodSync(tmp, 0o600);
      renameSync(tmp, file);
      return true;
    },
    /** The vault key, or null when none is kept. Throws when the keystore cannot unseal it. */
    open() {
      if (!existsSync(file)) return null;
      if (!available()) throw new Error('No system keystore');
      const key = safeStorage.decryptString(readFileSync(file));
      if (!KEY.test(key)) throw new Error('Corrupt key file');
      return key;
    },
    remove() {
      rmSync(file, { force: true });
      return true;
    },
    legacy: {
      /** The nostr secret kept for pubkey before the vault held it, as hex, or null. */
      open(pubkey) {
        const path = legacyFile(pubkey);
        if (!existsSync(path)) return null;
        if (!available()) throw new Error('No system keystore');
        const secret = safeStorage.decryptString(readFileSync(path));
        if (!HEX64.test(secret)) throw new Error('Corrupt key file');
        return secret;
      },
      remove(pubkey) {
        rmSync(legacyFile(pubkey), { force: true });
        return true;
      },
    },
  };
}

module.exports = { keystore };
