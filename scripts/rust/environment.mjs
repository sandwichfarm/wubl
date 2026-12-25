import { existsSync } from 'node:fs';
import { join } from 'node:path';

// Apple clang lacks the WebAssembly backend required by secp256k1-sys.
// Only change the C tools used when targeting Wasm. Native builds retain their normal tools.
export function wasmEnvironment() {
  const env = { ...process.env };
  if (process.platform !== 'darwin' || env.CC_wasm32_unknown_unknown) return env;
  for (const prefix of ['/opt/homebrew', '/usr/local']) {
    for (const formula of ['llvm', 'llvm@20', 'llvm@21', 'llvm@22']) {
      const dir = join(prefix, 'opt', formula, 'bin');
      if (!existsSync(join(dir, 'clang'))) continue;
      env.CC_wasm32_unknown_unknown = join(dir, 'clang');
      env.AR_wasm32_unknown_unknown ??= join(dir, 'llvm-ar');
      return env;
    }
  }
  return env;
}
