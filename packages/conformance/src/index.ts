/**
 * Check one artifact in Chromium with the same device suite as @wubl/device.
 * Standalone HTML and Wasm use real FLOW bindings. Historical HTML additionally
 * runs upstream napplet-conformance for NIP-5D startup and sandbox checks.
 */
export { runConformance, runUpstream, runWubl, upstreamCli, type ConformanceReport, type RunOptions, type UpstreamResult } from './run.ts';
export { renderReport } from './report.ts';
export type { PageCheck } from './page.ts';
