import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';

export const root = resolve('test-results/flow-hosts');

export function runDirectory(label) {
  assert(label && /^[\w-]+$/.test(label), 'choose a run label using letters, digits, underscores or dashes');
  return join(root, label);
}
