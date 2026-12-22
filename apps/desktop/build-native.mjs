import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { native } from './native.mjs';

for (const { dir, bin } of native) {
  execFileSync('cargo', [
    'build', '--manifest-path', join(dir, 'Cargo.toml'), '--locked', '--release', '--bin', bin,
  ], { stdio: 'inherit' });
}
