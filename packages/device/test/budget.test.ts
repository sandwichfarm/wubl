import { describe, expect, it } from 'vitest';
import { checkDevice } from '../src/conformance.ts';
import type { DeviceDefinition } from '../src/core.ts';

/** A device that spends a fixed time per block: the budget check must still catch it. */
const busy = (ms: number): DeviceDefinition => ({
  name: 'busy', role: 'instrument', params: [], pages: [],
  create: () => ({
    render(out, off, frames) { const t = performance.now(); while (performance.now() - t < ms * (frames / 512)) { /* spin */ } for (let i = 0; i < frames; i++) { out[(off + i) * 2] = 0; } },
  }),
});

describe('render budget', () => {
  it('fails a device that is slow on every block', () => {
    const r = checkDevice(busy(2.5));
    const b = r.checks.find((c) => c.name.startsWith('render budget'))!;
    expect(b.ok).toBe(false);
    expect(r.msPerBlock).toBeGreaterThan(2);
  });
});
