import { join } from 'node:path';

/** Reuse the exact historical guest build for browser coverage and release. */
export function legacyGuestOptions(root, minify = true) {
  return {
    entryPoints: [join(root, 'packages/device/src/legacy-guest.ts')],
    bundle: true, write: false, format: 'iife', target: 'es2022', minify, legalComments: 'none',
    outfile: 'legacy-guest.js',
  };
}
