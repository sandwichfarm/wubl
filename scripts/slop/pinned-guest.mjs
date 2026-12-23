// The standalone shim distributes six upstream sources with their full export
// surface. Verify the bytes produced by scripts/flow/guest.mjs, including the
// license and import rewrites. A generated header alone never exempts a file.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { readAt } from './changes.mjs';

const root = 'packages/shim/src/generated/';
const digests = new Map([
  [root + 'flow/binding.ts', '9effb599ca53998506130a530ba08d5965cec5246df2d0c9be0198db7eb8f857'],
  [root + 'flow/payload.ts', 'ea0428f0704b0496a1e687d22b367278624be33e28129f3452fec1c77136ad61'],
  [root + 'flow/types.ts', 'c77235e9fe44b478803fd44f54d59f6ddd66c45c066dc8d414234cb1df1cebac'],
  [root + 'resource/resource-transport.ts', 'cba612c4f3d7215f67026cc9ed5c482708432841194ecdcb3a4a9ce572878051'],
  [root + 'resource/shim.ts', 'fe96c513c0ff0979a1828b226d930a023123d9c156b0fe0f68387f6a3286d85e'],
  [root + 'theme/shim.ts', '752ab9f358a40a943f01530de4c4ee462b9319c48425028f1b878d469e54f0d9'],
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
