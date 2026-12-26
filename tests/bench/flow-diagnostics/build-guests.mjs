// Build the authoring examples before freezing the measurement manifest.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { guestLink, portableEnvironment } from '../../../flow-guests/build.mjs';

export const examples = join(import.meta.dirname, 'guests');
const target = 'wasm32-unknown-unknown';
const compiled = join(examples, 'target', target, 'release', 'examples');

// Reject older local binaries as well as a fresh build with unremapped panic strings.
export function compiledExample(name, directory = compiled) {
  const bytes = readFileSync(join(directory, name + '.wasm'));
  const repo = resolve(import.meta.dirname, '../../..');
  for (const prefix of [homedir() + sep, repo + sep, '/Users/', '/private/var/folders/']) {
    assert.ok(!bytes.includes(prefix), 'Local path embedded in diagnostic guest');
  }
  return bytes;
}

if (import.meta.main) {
  const env = portableEnvironment();
  for (const name of ['gain', 'sine']) {
    execFileSync('cargo', [
      'rustc', '--locked', '--release', '--example', name, '--target', target, '--target-dir', 'target',
      '--', ...guestLink,
    ], { cwd: examples, env, stdio: 'inherit' });
    compiledExample(name);
  }
}
