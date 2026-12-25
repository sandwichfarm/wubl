// The standalone shim distributes six upstream sources with their full export
// surface. Verify the bytes produced by scripts/flow/guest.mjs, including the
// license and import rewrites. A generated header alone never exempts a file.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { readAt } from './changes.mjs';

const root = 'packages/shim/src/generated/';
const digests = new Map([
  [root + 'flow/binding.ts', 'be8eebc7eb2b92cd3d1f42438bcbd7cbc37980950c5d39a5ee1fbefcbe9c4e42'],
  [root + 'flow/payload.ts', 'c72d7c0877c4be94dcd8a8c2a7c19b664b31388db6e8ffde9672b6926f51d746'],
  [root + 'flow/types.ts', 'eace56f71e3872eb5343575d66611fd065dd14e0318e4714644c8194f4482e14'],
  [root + 'resource/resource-transport.ts', '455ff6e6e7f2fd24b5d9d3b0dc663793537a2bfbc6a0ad3bbbe16833583c66f5'],
  [root + 'resource/shim.ts', 'a7b6a0ea4481e95e51a6788c9e61409c0ba60f253d100bc32abbe0f9a066fe3f'],
  [root + 'theme/shim.ts', 'b25dc3a49d33f80df0e50cf68533282a60a7e15972825caf913a60f06068609e'],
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
