/**
 * The numbers behind the slop gate. Each sits near the 95th-98th percentile of
 * main when the gate was added (2026-12), so ordinary wubl code passes and only
 * the outliers are held. Code already over a limit may shrink but not grow.
 */
export const SOURCE_LIMITS = {
  fileLines: 500,
  functionLines: 80,
  complexity: 20,
  cognitive: 25,
  depth: 4,
  params: 5,
  callbacks: 3,
};

/** Tests may be long and flat, but not tangled. */
export const TEST_LIMITS = { ...SOURCE_LIMITS, functionLines: 150, callbacks: 5 };

/**
 * Lines a file or function already over its limit may still gain in one change:
 * room to wire in code that lives elsewhere, not to write it there.
 */
export const WIRING_LINES = { 'max-lines': 10, 'max-lines-per-function': 5 };

/** Copy-paste: the smallest clone worth reporting, and how much of it must be newly written. */
export const CLONE_LIMITS = { tokens: 70, lines: 10, addedLines: 5 };

/**
 * What each workspace package may import from the others. An edge that is not
 * here is a design decision: add it in its own commit and say why.
 */
export const LAYERS = {
  'packages/protocol': [],
  // The host and the SDK must agree on one device format and clock.
  'packages/sdk': ['protocol'],
  // Host and Studio share slot math, module deadlines and compiled code for sink workers.
  'packages/host': ['protocol', 'engine/slot', 'engine/lifecycle', 'engine/worker'],
  'packages/nostr': [],
  'packages/shim': ['sdk'],
  'packages/device': ['protocol', 'sdk'],
  'packages/op1': ['device'],
  'packages/engine': ['protocol', 'device-torus'],
  'packages/worklet': ['engine'],
  'packages/conformance': ['device', 'protocol', 'sdk'],
  'packages/cvm': ['protocol', 'sdk'],
  'packages/cli': ['conformance', 'cvm', 'device', 'sdk'],
  'devices/*': ['device', 'op1'],
  'apps/web': [],
  // Only the fixed, bundled four-voice reference patch is available to the calibration worker.
  'apps/studio': ['device-poly/calibration', 'device-torus', 'engine', 'host', 'nostr', 'protocol', 'worklet'],
};
