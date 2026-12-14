/**
 * The device SDK as one global, `wubl`, for modules written at runtime (by the
 * studio's agent or anyone pasting plain JavaScript) where no bundler runs.
 * scripts/build-devices.mjs bundles this file as an IIFE into
 * apps/studio/src/generated/device-runtime.ts; the studio inlines it ahead of
 * the module's own script in the single-file HTML it loads.
 */
import * as sdk from './index.ts';

(globalThis as unknown as { wubl: typeof sdk }).wubl = sdk;
