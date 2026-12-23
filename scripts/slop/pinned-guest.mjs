// The standalone shim distributes six upstream sources with their full export
// surface. Verify the bytes produced by scripts/flow/guest.mjs, including the
// license and import rewrites. A generated header alone never exempts a file.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { readAt } from './changes.mjs';

const root = 'packages/shim/src/generated/';
const digests = new Map([
  [root + 'flow/binding.ts', 'bcd21ed1bcbf4e87ae6883805e6afbcb6c46088db1e63b19d08296bd1d84a50f'],
  [root + 'flow/payload.ts', 'f9c7a1f886ca0024c6c33206c11d5ae9d09b89e7524f54a5457f1f6b0aef171a'],
  [root + 'flow/types.ts', '9f3e3ae4bcf16ba57b0b68d955a2cc65414cb19b749469102e43de47d242bc10'],
  [root + 'resource/resource-transport.ts', '605cb4255bc39c5fc70ec7e518c8d12eb9fd2b6d1f1a25905d13884647c9c84a'],
  [root + 'resource/shim.ts', 'b238f07bc8788abc1e8b04a29c06a5ef1fd56bf00737dab44951ce64eb06b2f0'],
  [root + 'theme/shim.ts', '6d16248b90cbf184d4228b997a440ea814ae9522d6621fb9e37e2e7c9dea817a'],
]);

function source(file, committed) {
  if (committed) return readAt('HEAD', file);
  if (!lstatSync(file).isFile()) return null;
  return readFileSync(file);
}

function matches(file, hash, read) {
  try {
    const bytes = read(file);
    return bytes !== null && createHash('sha256').update(bytes).digest('hex') === hash;
  } catch {
    // A missing file, unavailable commit or read error must fail the pin check.
    return false;
  }
}

function mismatch(file) {
  return {
    file, line: 1, rule: 'pinned-source',
    message: 'Unexpected guest source. Regenerate from the pinned revision and verify the import rewrites in scripts/flow/README.md.',
  };
}

export function verifyGuestSources(changes, committed, read = file => source(file, committed)) {
  const problems = [];
  const verified = new Set();
  for (const [file, hash] of digests) {
    if (matches(file, hash, read)) verified.add(file);
    else problems.push(mismatch(file));
  }
  for (const { path } of changes) {
    if (path.startsWith(root) && !digests.has(path)) problems.push(mismatch(path));
  }
  return { authored: changes.filter(({ path }) => !verified.has(path)), problems };
}
