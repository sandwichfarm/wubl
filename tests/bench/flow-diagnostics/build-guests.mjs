// Build the authoring examples before freezing the measurement manifest.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { guestLink } from '../../../flow-guests/build.mjs';

export const examples = join(import.meta.dirname, 'guests');
const target = 'wasm32-unknown-unknown';
export const compiled = join(examples, 'target', target, 'release', 'examples');

if (import.meta.main) {
  for (const name of ['gain', 'sine']) {
    execFileSync('cargo', [
      'rustc', '--locked', '--release', '--example', name, '--target', target, '--target-dir', 'target',
      '--', ...guestLink,
    ], { cwd: examples, stdio: 'inherit' });
  }
}
