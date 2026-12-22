import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll } from 'vitest';

// Capture the real bindings and the raw worklet. The subclass delegates to
// WebAssembly unchanged. Only coverage builds export capture_profile.
const original = WebAssembly.Instance;
const instances = new Set();
WebAssembly.Instance = class extends original {
  constructor(...args) {
    super(...args);
    if (typeof this.exports.capture_profile === 'function') instances.add(this.exports);
  }
};

afterAll(() => {
  WebAssembly.Instance = original;
  for (const wasm of instances) {
    const snapshot = wasm.capture_profile();
    const start = Number(snapshot & 0xffffffffn);
    const length = Number(snapshot >> 32n);
    const bytes = new Uint8Array(wasm.memory.buffer, start, length);
    // Identical snapshots have identical covered regions. Keeping one avoids
    // writing the same startup counters for every unit test in every process.
    const hash = createHash('sha256').update(bytes).digest('hex');
    writeFileSync(join(process.env.WUBL_PROFILES, hash + '.profraw'), bytes);
  }
  instances.clear();
});
