import { describe, expect, it } from 'vitest';
import { harness } from '@wubl/device/conformance';
import type { DeviceEvent } from '@wubl/device';
import { definition } from '../src/device.ts';

function hit(set: Record<string, number>, note = 36, blocks = 6): Float32Array {
  const h = harness(definition);
  const pcm: number[] = [];
  for (let b = 0; b < blocks; b++) {
    const ev: DeviceEvent[] = b === 0 ? [...Object.entries(set).map(([id, value]) => ({ t: 0, kind: 'param' as const, id, value })), { t: 1, kind: 'on', note, vel: 1 }] : [];
    pcm.push(...h.render(ev));
  }
  return Float32Array.from(pcm);
}
const diff = (a: Float32Array, b: Float32Array): number => { let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i]! - b[i]!); return d / a.length; };

describe('dbox', () => {
  for (const id of ['pitch', 'wave', 'env', 'xmod', 'pitch2', 'wave2', 'env2', 'filter']) {
    it(`${id} changes the drum`, () => {
      const [lo, hi] = id === 'xmod' ? [0, 7] : [5, 95];
      expect(diff(hit({ [id]: lo }, 37), hit({ [id]: hi }, 37))).toBeGreaterThan(1e-4);
    });
  }
  it('stops the whole kit on the panic sample and accepts another hit in the same block', () => {
    const pcm = harness(definition).render([
      { t: 0, kind: 'on', note: 36, vel: 1 }, { t: 50, kind: 'on', note: 38, vel: 1 },
      { t: 211, kind: 'panic' }, { t: 366, kind: 'on', note: 37, vel: 0.8 },
    ]);
    expect(pcm.subarray(2 * 200, 2 * 211).some((v) => v !== 0)).toBe(true);
    expect(pcm.subarray(2 * 211, 2 * 366).every((v) => v === 0)).toBe(true);
    expect(pcm.subarray(2 * 366).some((v) => v !== 0)).toBe(true);
  });

  it('every key is a different drum', () => {
    const sounds = definition.voices!.map((_, i) => hit({}, 36 + i, 3));
    for (let i = 1; i < sounds.length; i++) expect(diff(sounds[i]!, sounds[i - 1]!)).toBeGreaterThan(1e-4);
  });
  it('keys outside the kit are ignored', () => {
    expect(hit({}, 60).every((x) => x === 0)).toBe(true);
  });
});
