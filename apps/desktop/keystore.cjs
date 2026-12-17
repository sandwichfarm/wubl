// Nostr keys kept on this computer: each secret is sealed by the OS keystore (Electron safeStorage:
// Keychain, DPAPI or libsecret) and written to <dir>/<pubkey> with mode 0600. Only the main process
// sees plaintext. Linux's 'basic_text' backend is a hard-coded password, not a keystore, so it counts
// as unavailable and the studio falls back to a passphrase (ncryptsec) instead.
const { mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync } = require('node:fs');
const { join } = require('node:path');

const HEX64 = /^[0-9a-f]{64}$/;

function keystore(dir, safeStorage, platform = process.platform) {
  const available = () => {
    try {
      if (!safeStorage.isEncryptionAvailable()) return false;
      if (platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text') return false;
      return true;
    } catch { return false; }
  };
  const file = pubkey => {
    if (typeof pubkey !== 'string' || !HEX64.test(pubkey)) throw new Error('Invalid pubkey');
    return join(dir, pubkey);
  };
  return {
    available,
    save(pubkey, secretHex) {
      const path = file(pubkey);
      if (typeof secretHex !== 'string' || !HEX64.test(secretHex)) throw new Error('Invalid secret');
      if (!available()) throw new Error('No system keystore');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(path, safeStorage.encryptString(secretHex), { mode: 0o600 });
      chmodSync(path, 0o600);
      return true;
    },
    open(pubkey) {
      const path = file(pubkey);
      if (!existsSync(path)) return null;
      if (!available()) throw new Error('No system keystore');
      const secret = safeStorage.decryptString(readFileSync(path));
      if (!HEX64.test(secret)) throw new Error('Corrupt key file');
      return secret;
    },
    remove(pubkey) {
      rmSync(file(pubkey), { force: true });
      return true;
    },
  };
}

module.exports = { keystore };
