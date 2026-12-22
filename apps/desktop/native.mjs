import { join, resolve } from 'node:path';
import { root } from './paths.mjs';

// Each binary has one source directory, installed filename and archive manifest key.
const targets = [
  ['helper', 'audio', 'wubl-audio'],
  ['relay', 'social', 'wubl-relay'],
  ['verifier', '../../rust', 'wubl-verify'],
];

export const native = targets.map(([key, folder, bin]) => {
  const dir = resolve(root, folder);
  const filename = process.platform === 'win32' ? bin + '.exe' : bin;
  const target = resolve(process.env.CARGO_TARGET_DIR ?? join(dir, 'target'));
  return { key, dir, bin, filename, compiled: join(target, 'release', filename) };
});
