import { describe, expect, it } from 'vitest';
import { harness } from '@wubl/device/conformance';
import type { DeviceDefinition, DeviceEvent } from '@wubl/device';
import { definition as squash } from '../src/device.ts';
import { definition as drums } from '../../drums/src/device.ts';
import { definition as keys } from '../../keys/src/device.ts';

// Real instruments through fx-squash: at rest the band gain is the full makeup, so a hit
// overshoots until the attack catches it. That should be a few milliseconds, not tens.
const B = 512;
const withDefaults = (d: DeviceDefinition, set: Record<string, number>): DeviceDefinition => ({ ...d, params: d.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });

function ceilingTime(src: DeviceDefinition, notes: (b: number, t: number) => DeviceEvent[], fx: Record<string, number>) {
  const a = harness(src); const f = harness(withDefaults(squash, fx));
  let over = 0; let n = 0; let run = 0; let longest = 0;
  for (let b = 0; b < 400; b++) {
    const y = f.render([], a.render(notes(b, a.t)));
    for (let i = 0; i < B; i++) {
      const v = Math.max(Math.abs(y[i * 2]!), Math.abs(y[i * 2 + 1]!)); n++;
      if (v > 0.8) { over++; run++; if (run > longest) longest = run; } else run = 0;
    }
  }
  return { share: over / n, longestMs: longest / 48 };
}

const beat = (b: number, t: number): DeviceEvent[] =>
  b % 12 === 0 ? [{ t, kind: 'on', note: 36, vel: 1 }, { t: t + 2000, kind: 'off', note: 36 }]
  : b % 12 === 6 ? [{ t, kind: 'on', note: 38, vel: 0.9 }, { t: t + 2000, kind: 'off', note: 38 }]
  : b % 3 === 0 ? [{ t, kind: 'on', note: 42, vel: 0.6 }, { t: t + 500, kind: 'off', note: 42 }] : [];
const chords = (b: number, t: number): DeviceEvent[] =>
  b % 47 === 0 ? [48, 55, 60, 64].map((p) => ({ t, kind: 'on' as const, note: p, vel: 0.9 }))
  : b % 47 === 30 ? [48, 55, 60, 64].map((p) => ({ t, kind: 'off' as const, note: p })) : [];

describe('fx-squash on real instruments', () => {
  for (const [name, src, ev] of [['drums', drums, beat], ['keys', keys, chords]] as const) {
    for (const fx of [{}, { depth: 100 }, { depth: 100, time: 0 }]) {
      it(`${name} ${JSON.stringify(fx)}: hits touch the ceiling only briefly`, () => {
        const r = ceilingTime(src, ev, fx);
        expect(r.share).toBeLessThan(0.01);
        expect(r.longestMs).toBeLessThan(5);
      });
    }
  }
});
