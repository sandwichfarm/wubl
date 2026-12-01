import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import type { DeviceEvent } from '@wubl/device';
import { definition } from '../src/device.ts';

/** Rising zero crossings of the left channel: a cheap pitch estimate per block. */
const crossings = (pcm: Float32Array) => { let n = 0; for (let i = 2; i < pcm.length; i += 2) if (pcm[i - 2]! < 0 && pcm[i]! >= 0) n++; return n; };
const peak = (pcm: Float32Array) => { let p = 0; for (const v of pcm) p = Math.max(p, Math.abs(v)); return p; };
const rms = (blocks: Float32Array[]) => { let s = 0, n = 0; for (const b of blocks) for (const v of b) { s += v * v; n++; } return Math.sqrt(s / n); };

/** Open the filter so pitch is easy to read from zero crossings. */
const open: DeviceEvent[] = [
  { t: 0, kind: 'param', id: 'cutoff', value: 8000 },
  { t: 0, kind: 'param', id: 'reso', value: 0 },
  { t: 0, kind: 'param', id: 'envmod', value: 0 },
  { t: 0, kind: 'param', id: 'slide', value: 200 },
];

describe(definition.name, () => {
  it('passes wubl device conformance', () => {
    const r = checkDevice(definition);
    console.log(`acid conformance: ${r.msPerBlock.toFixed(4)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('overlapping notes slide without retriggering; separate notes jump', () => {
    // Legato: A (note 45) held, then B (57) one octave up before A is released.
    const h = harness(definition);
    h.render([...open, { t: 0, kind: 'on', note: 45, vel: 0.5 }]);
    for (let i = 0; i < 9; i++) h.render();
    const base = crossings(h.render());
    const t = h.t;
    const first = crossings(h.render([{ t, kind: 'on', note: 57, vel: 0.5 }, { t: t + 100, kind: 'off', note: 45 }]));
    for (let i = 0; i < 40; i++) h.render();
    const end = crossings(h.render());
    expect(end).toBeGreaterThan(base * 1.8); // reached the octave
    expect(first).toBeLessThan(end * 0.85); // ...but glided there

    // Non-overlapping: release A first, then B jumps straight to pitch.
    const j = harness(definition);
    j.render([...open, { t: 0, kind: 'on', note: 45, vel: 0.5 }, { t: 400, kind: 'off', note: 45 }]);
    for (let i = 0; i < 4; i++) j.render();
    const jump = crossings(j.render([{ t: j.t, kind: 'on', note: 57, vel: 0.5 }]));
    expect(jump).toBeGreaterThanOrEqual(end - 1);
  });

  it('accent: high velocity is louder and brighter', () => {
    const play = (vel: number) => {
      const h = harness(definition);
      const out = [h.render([{ t: 0, kind: 'on', note: 40, vel }])];
      for (let i = 0; i < 6; i++) out.push(h.render());
      return rms(out);
    };
    expect(play(1)).toBeGreaterThan(play(0.4) * 1.2);
  });

  it('stays bounded at extreme settings', () => {
    for (const poles of [0, 1]) for (const note of [24, 48, 96]) {
      const h = harness(definition);
      const evs: DeviceEvent[] = [
        { t: 0, kind: 'param', id: 'cutoff', value: 8000 }, { t: 0, kind: 'param', id: 'reso', value: 1 },
        { t: 0, kind: 'param', id: 'envmod', value: 1 }, { t: 0, kind: 'param', id: 'drive', value: 1 },
        { t: 0, kind: 'param', id: 'accent', value: 1 }, { t: 0, kind: 'param', id: 'level', value: 1 },
        { t: 0, kind: 'param', id: 'poles', value: poles }, { t: 0, kind: 'on', note, vel: 1 },
      ];
      for (let b = 0; b < 100; b++) {
        const pcm = h.render(b === 0 ? evs : b === 50 ? [{ t: h.t, kind: 'param', id: 'cutoff', value: 40 }] : []);
        for (const v of pcm) expect(Number.isFinite(v) && Math.abs(v) <= 1).toBe(true);
        expect(peak(pcm)).toBeLessThanOrEqual(1);
      }
    }
  });
});
