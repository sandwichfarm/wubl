// One fixed private memory per processor. Portability checks run on the final bytes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const guestModules = [['acid', 'acid.wasm'], ['saturate', 'fx-saturate.wasm']];
export const guestLink = ['-C', 'link-arg=--initial-memory=4194304', '-C', 'link-arg=--max-memory=4194304'];

// Cargo hashes an external path dependency's absolute directory into Rust
// symbol names. Give the same pinned SDK a stable workspace-relative path.
function linkGuest(cwd, dependency) {
  const sdk = join(dependency, 'crates', 'flow-guest');
  const alias = join(cwd, 'target', 'flow-guest');
  mkdirSync(join(cwd, 'target'), { recursive: true });
  if (!existsSync(alias)) symlinkSync(sdk, alias, 'junction');
  assert.equal(realpathSync(alias), realpathSync(sdk), 'Stale SDK link. Run cargo clean in flow-guests.');
}

// Rust embeds panic locations, including absolute paths for path dependencies.
function portableBuild(cwd) {
  const root = dirname(cwd);
  const dependency = join(root, 'vendor', 'flow');
  linkGuest(cwd, dependency);
  const inherited = process.env.CARGO_ENCODED_RUSTFLAGS ?? process.env.RUSTFLAGS?.trim().split(/\s+/).join('\x1f');
  const flags = [
    inherited,
    `--remap-path-prefix=${homedir()}=/home/build`,
    `--remap-path-prefix=${root}=.`,
    `--remap-path-prefix=${realpathSync(dependency)}=./vendor/flow`,
  ].filter(Boolean);
  return { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') };
}

if (import.meta.main) {
  const cwd = import.meta.dirname;
  const env = portableBuild(cwd);
  const target = 'wasm32-unknown-unknown';
  const dist = join(cwd, 'dist');
  mkdirSync(dist, { recursive: true });

  for (const [module, filename] of guestModules) {
    execFileSync('cargo', [
      'rustc', '--config', 'paths=["target/flow-guest"]', '--locked', '--release', '--lib',
      '--target', target, '--target-dir', 'target',
      '-p', `wubl-flow-${module}`, '--', ...guestLink,
    ], { cwd, env, stdio: 'inherit' });
    copyFileSync(join(cwd, 'target', target, 'release', `wubl_flow_${module}.wasm`), join(dist, filename));
  }
}
