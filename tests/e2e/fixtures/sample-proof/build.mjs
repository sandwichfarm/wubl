import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Only the interop test builds this guest. Keep the 5 MiB sample store and
// both SDK mailboxes inside one fixed 8 MiB memory.
export function buildSampleProof() {
  const target = 'wasm32-unknown-unknown';
  const out = mkdtempSync(join(tmpdir(), 'wubl-sample-proof-'));
  try {
    execFileSync('cargo', [
      'rustc', '--frozen', '--release', '--lib', '--target', target, '--target-dir', out,
      '--', '-C', 'link-arg=--initial-memory=8388608', '-C', 'link-arg=--max-memory=8388608',
    ], { cwd: import.meta.dirname, stdio: 'pipe' });
    return new Uint8Array(readFileSync(join(out, target, 'release', 'wubl_sample_proof.wasm')));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
