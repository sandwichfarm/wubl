/**
 * @wubl/conformance: is this file a wubl module?
 *
 * Two passes over one built HTML artifact:
 * 1. upstream `napplet-conformance` (@napplet/conformance-cli, napplet/napplet,
 *    MIT): the NIP-5D boot, sandbox and forbidden-globals checks every napplet
 *    must pass, run unchanged;
 * 2. wubl's device protocol over NAP-FLOW in headless Chromium, using the same
 *    check suite as `checkDevice` in @wubl/device, against the real artifact.
 */
export { runConformance, runUpstream, runWubl, upstreamCli, type ConformanceReport, type RunOptions, type UpstreamResult } from './run.ts';
export { renderReport } from './report.ts';
export type { PageCheck } from './page.ts';
