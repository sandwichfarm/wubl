import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';

export const digest = value => createHash('sha256').update(value).digest('hex');

// Local reviews may include uncommitted changes. A Git HEAD alone cannot
// identify those bytes or detect a source edit between two target runs.
export function sourceIdentity(root, paths) {
  const entries = Array.from(paths).sort().map(path => {
    const bytes = readFileSync(path);
    const file = relative(root, path).split(sep).join('/');
    const lineCount = bytes.toString().split('\n').length - Number(!bytes.length || bytes.at(-1) === 10);
    return [file, { sha256: digest(bytes), lineCount }];
  });
  return { sha256: digest(JSON.stringify(entries)), files: Object.fromEntries(entries) };
}

export function verifyIdentity(identity, root, paths) {
  const current = sourceIdentity(root, paths);
  if (current.sha256 === identity.sha256) {
    assert.deepEqual(identity.files, current.files, 'Source inventory differs from its digest');
    return;
  }
  const files = new Set([...Object.keys(current.files), ...Object.keys(identity.files)]);
  const changed = [...files].filter(path => current.files[path]?.sha256 !== identity.files[path]?.sha256);
  assert.fail('Sources changed during coverage collection. Rerun after edits to ' + changed.join(', '));
}

// Different jobs may start at different commits. Before publishing, verify
// the measured bytes of every target against a single immutable Git tree.
export function verifyRevision(root, revision, identities) {
  assert.match(revision, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
  const files = identities.flatMap(identity => Object.entries(identity.files));
  assert(files.length, 'Empty source inventory');
  const input = files.map(([path]) => {
    assert.doesNotMatch(path, /[\r\n]/);
    return revision + ':' + path + '\n';
  }).join('');
  const output = execFileSync('git', ['cat-file', '--batch'], { cwd: root, input, maxBuffer: 128 * 1024 ** 2 });
  let offset = 0;
  for (const [path, { sha256 }] of files) {
    const newline = output.indexOf(10, offset);
    const header = /^([a-f0-9]+) blob (\d+)$/.exec(output.toString('utf8', offset, newline));
    assert(header, 'Source missing at ' + revision + ' in ' + path);
    const end = newline + 1 + Number(header[2]);
    assert.equal(output[end], 10);
    assert.equal(digest(output.subarray(newline + 1, end)), sha256, 'Source differs at ' + revision + ' in ' + path);
    offset = end + 1;
  }
  assert.equal(offset, output.length);
}

// Retain the physical additions without a line counter for independent review.
// Includes types, comments and multiline expressions attributed to another line.
export function unmappedChanges({ lineCount }, change, measured) {
  if (!change) return [];
  const added = change === 'new' ? Array.from({ length: lineCount }, (_, i) => i + 1) : [...change];
  return added.filter(line => !measured.has(line));
}
