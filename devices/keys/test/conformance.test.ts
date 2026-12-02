import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import type { DeviceEvent } from '@wubl/device';
import { definition } from '../src/device.ts';

const B = 512;
const withDefaults = (set: Record<string, number>) => ({ ...definition, params: definition.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });

function play(def: typeof definition, events: DeviceEvent[], blocks: number) {
  const h = harness(def);
  const L: number[] = [];
  for (let b = 0; b < blocks; b++) {
    const pcm = h.render(events.filter((e) => e.t >= b * B && e.t < (b + 1) * B));
    for (let i = 0; i < B; i++) L.push(pcm[i * 2]!);
  }
  return L;
}
const rms = (a: number[], from: number, to: number) => { let s = 0; for (let i = from; i < to; i++) s += a[i]! * a[i]!; return Math.sqrt(s / (to - from)); };

describe('keys', () => {
  for (const [model, name] of [[0, 'EP'], [1, 'FELT'], [2, 'BELL']] as const) {
    it(`passes conformance (${name})`, () => {
      const r = checkDevice(withDefaults({ model }));
      console.log(`keys ${name} ${r.msPerBlock.toFixed(3)} ms/block`);
      expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    });
  }

  it('a ten-note chord stays bounded and under budget', () => {
    const def = withDefaults({ model: 1, drive: 100 });
    const ev: DeviceEvent[] = [48, 52, 55, 59, 62, 64, 67, 71, 74, 76].map((note, i) => ({ t: i * 7, kind: 'on', note, vel: 1 }));
    const L = play(def, ev, 40);
    expect(Math.max(...L.map(Math.abs))).toBeLessThan(1.05);
    expect(rms(L, 0, 4800)).toBeGreaterThan(0.02);
  });

  it('decays like a struck string, and release cuts it short', () => {
    const held = play(definition, [{ t: 0, kind: 'on', note: 60, vel: 0.8 }], 200);
    const early = rms(held, 2400, 7200); const late = rms(held, 90000, 100000);
    expect(late).toBeLessThan(early * 0.6);
    const cut = play(definition, [{ t: 0, kind: 'on', note: 60, vel: 0.8 }, { t: 4800, kind: 'off', note: 60 }], 200);
    expect(rms(cut, 90000, 100000)).toBeLessThan(late * 0.01 + 1e-9);
  });

  it('louder when struck harder', () => {
    const soft = play(definition, [{ t: 0, kind: 'on', note: 60, vel: 0.3 }], 20);
    const hard = play(definition, [{ t: 0, kind: 'on', note: 60, vel: 1 }], 20);
    expect(rms(hard, 0, 9000)).toBeGreaterThan(rms(soft, 0, 9000) * 1.5);
  });
});
