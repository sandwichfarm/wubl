// Bundled production effects (issue #46, part A): fx-eq, fx-comp, fx-saturate, fx-transient. Each must pass the
// module workbench's checks, and do what it says to known signals.
import { describe, expect, it } from 'vitest';
import { harness } from '../../../packages/device/src/conformance.ts';
import type { DeviceDefinition } from '../../../packages/device/src/index.ts';
import { testModule } from '../src/bench/suite.ts';
import { openDefinition } from './bench-definition.ts';
import { curveDb, definition as eq } from '../../../devices/fx-eq/src/device.ts';
import { definition as comp } from '../../../devices/fx-comp/src/device.ts';
import { definition as sat, DRIVE_MAX, GROUP_DELAY, LATENCY } from '../../../devices/fx-saturate/src/device.ts';
import { definition as tr } from '../../../devices/fx-transient/src/device.ts';

const B = 512;
const SR = 48000;
const DEVICES: [string, DeviceDefinition][] = [['fx-eq', eq], ['fx-comp', comp], ['fx-saturate', sat], ['fx-transient', tr]];
const withDefaults = (def: DeviceDefinition, set: Record<string, number>): DeviceDefinition => ({ ...def, params: def.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });
const dB = (a: number) => 20 * Math.log10(a);

/** Run `input` (mono, both channels) through a fresh instance; returns the left channel. */
function run(def: DeviceDefinition, set: Record<string, number>, input: Float32Array): Float32Array {
  const h = harness(withDefaults(def, set));
  const out = new Float32Array(input.length);
  for (let b = 0; b * B < input.length; b++) {
    const x = new Float32Array(B * 2);
    for (let i = 0; i < B && b * B + i < input.length; i++) x[i * 2] = x[i * 2 + 1] = input[b * B + i]!;
    const y = h.render([], x);
    for (let i = 0; i < B && b * B + i < input.length; i++) out[b * B + i] = y[i * 2]!;
  }
  return out;
}
/** |DFT| of `x` at `hz`. */
function goertzel(x: Float32Array, hz: number, from = 0, to = x.length): number {
  let re = 0; let im = 0;
  for (let n = from; n < to; n++) { const w = (2 * Math.PI * hz * n) / SR; re += x[n]! * Math.cos(w); im -= x[n]! * Math.sin(w); }
  return Math.hypot(re, im);
}
const sine = (n: number, hz: number, amp: number) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR));
const peak = (x: Float32Array, from: number, to: number) => { let p = 0; for (let i = from; i < to; i++) p = Math.max(p, Math.abs(x[i]!)); return p; };
const rms = (x: Float32Array, from: number, to: number) => { let s = 0; for (let i = from; i < to; i++) s += x[i]! * x[i]!; return Math.sqrt(s / (to - from)); };

describe('production modules A: workbench', () => {
  for (const [name, def] of DEVICES) {
    it(`${name} passes every workbench check`, async () => {
      const r = await testModule(openDefinition(def));
      // CPU only has to stay under the 1.5 ms budget on average here: beside other test files, or on a busy CI runner,
      // its heaviest scenario can read high enough to warn or fail.
      const bad = r.checks.filter((c) => c.id !== 'cpu' && (c.status === 'fail' || c.status === 'warn'));
      console.log(`${name}: ${r.verdict}, cpu ${r.cpu.ms_per_block} ms/block (worst ${r.cpu.worst} ${r.cpu.scenarios[r.cpu.worst!]}), ${r.checks.map((c) => `${c.id}=${c.status}`).join(' ')}`);
      expect(bad, JSON.stringify(bad)).toEqual([]);
      expect(r.cpu.ms_per_block!).toBeLessThan(1.5);
    }, 120_000);
  }

  it('MIX 0 is the dry input bit for bit, at extreme settings', () => {
    const extreme: Record<string, Record<string, number>> = {
      'fx-eq': { p2_g: 24, p2_dyn: -24, p2_thr: -60, lc_on: 1, hc_on: 1, out: 24 },
      'fx-comp': { thresh: -60, ratio: 20, mode: 1, makeup: 24 },
      'fx-saturate': { drive: 12, type: 2, tone: 100 },
      'fx-transient': { attack: 100, sustain: -100, out: 12 },
    };
    for (const [name, def] of DEVICES) {
      const h = harness(withDefaults(def, { ...extreme[name], mix: 0 }));
      for (let b = 0; b < 6; b++) {
        const x = new Float32Array(B * 2);
        for (let i = 0; i < B; i++) { x[i * 2] = 0.6 * Math.sin((2 * Math.PI * 97 * (b * B + i)) / SR); x[i * 2 + 1] = 0.3 * Math.sin((2 * Math.PI * 1301 * (b * B + i)) / SR); }
        // A device that declares latency delays its dry by exactly that many frames (the host compensates).
        const lat = def.latency ?? 0;
        const y = h.render([], x);
        expect(y.subarray(lat * 2), name).toEqual(x.subarray(0, x.length - lat * 2));
      }
    }
  });
});

describe('fx-eq', () => {
  const settings: Record<string, number>[] = [
    { ls_g: 4, ls_f: 120, p2_g: 6, p2_f: 1000, hs_g: -6, hs_f: 8000 },
    { lc_on: 1, lc_f: 100, hc_on: 1, hc_f: 6000, hc_q: 1.2 },
    { p1_g: 9, p1_f: 300, p1_q: 0.5, p3_g: -12, p3_f: 3000, p3_q: 4, p4_g: 3, p4_f: 9000, p4_q: 2 },
    { ls_g: -8, ls_f: 300, ls_q: 1.2, hs_g: 10, hs_f: 4000, lc_on: 1, lc_f: 40, lc_q: 2 },
  ];
  const freqs = [30, 50, 100, 150, 300, 600, 1000, 2000, 3000, 5000, 8000, 12000, 16000];

  it('the measured response matches curveDb (the curve the surface draws)', () => {
    let worst = 0;
    for (const s of settings) {
      const x = new Float32Array(B * 48); x[0] = 0.25;
      const y = run(eq, s, x);
      for (const hz of freqs) {
        const measured = dB(goertzel(y, hz) / 0.25);
        const err = Math.abs(measured - curveDb(s, SR, hz));
        worst = Math.max(worst, err);
        expect(err, `${JSON.stringify(s)} at ${hz} Hz: measured ${measured.toFixed(2)}, curve ${curveDb(s, SR, hz).toFixed(2)}`).toBeLessThan(0.5);
      }
    }
    console.log(`fx-eq max |measured − curveDb| ${worst.toFixed(4)} dB`);
  });

  it('a flat EQ is exactly flat', () => {
    for (const hz of freqs) expect(curveDb({}, SR, hz)).toBeCloseTo(0, 9);
  });

  it('dynamic band: cuts only while the band is loud', () => {
    const s = { p2_f: 1000, p2_dyn: -9, p2_thr: -30 };
    const level = (amp: number) => { const y = run(eq, s, sine(B * 40, 1000, amp)); return dB(rms(y, B * 30, B * 40) / (amp * Math.SQRT1_2)); };
    expect(Math.abs(level(0.01))).toBeLessThan(0.3); // −40 dBFS: below threshold, untouched
    expect(level(0.5)).toBeLessThan(-6); // −6 dBFS: well above, pulled down most of the 9 dB range
    expect(level(0.5)).toBeGreaterThan(-9.5);
  });
});

describe('fx-comp', () => {
  const base = { thresh: -20, ratio: 4, knee: 0, makeup: 0, attack: 5, release: 100 };
  const steady = (set: Record<string, number>, hz: number, inDb: number) => {
    const y = run(comp, set, sine(B * 60, hz, Math.pow(10, inDb / 20)));
    return dB(peak(y, B * 50, B * 60));
  };

  it('steady-state gain reduction matches the ratio above threshold', () => {
    const out = steady(base, 1000, -8);
    console.log(`fx-comp −8 dBFS in, thresh −20, 4:1 → ${out.toFixed(3)} dBFS (want −17, error ${(out + 17).toFixed(3)} dB)`);
    expect(Math.abs(out + 17)).toBeLessThan(0.5);
    expect(Math.abs(steady(base, 1000, -30) + 30)).toBeLessThan(0.1); // below threshold: untouched
    expect(Math.abs(steady({ ...base, ratio: 2 }, 1000, -4) + 12)).toBeLessThan(0.5);
  });

  it('MAKEUP adds gain and MIX 50 blends', () => {
    expect(Math.abs(steady({ ...base, makeup: 6 }, 1000, -8) + 11)).toBeLessThan(0.5);
    const half = steady({ ...base, mix: 50 }, 1000, -8);
    expect(half).toBeCloseTo(dB(0.5 * Math.pow(10, -8 / 20) + 0.5 * Math.pow(10, -17 / 20)), 0);
  });

  it('MULTI compresses each band on its own threshold', () => {
    const m = { ...base, mode: 1 };
    const mid = steady(m, 1000, -8);
    console.log(`fx-comp MULTI, 1 kHz −8 dBFS → ${mid.toFixed(3)} dBFS`);
    expect(Math.abs(mid + 17)).toBeLessThan(1);
    // Raising the mid band's threshold by 12 dB leaves the 1 kHz tone less compressed.
    expect(steady({ ...m, mid: 12 }, 1000, -8)).toBeGreaterThan(mid + 4);
    // With no compression, the bands sum back flat.
    for (const hz of [80, 200, 1000, 3000, 9000]) expect(Math.abs(steady({ ...m, ratio: 1 }, hz, -12) + 12), `${hz} Hz`).toBeLessThan(0.3);
  });
});

describe('fx-saturate', () => {
  it(`LATENCY is the wet path's delay (${LATENCY} samples)`, () => {
    expect(LATENCY).toBeGreaterThan(0);
    expect(sat.latency).toBe(LATENCY);
    expect((harness(sat).out[0] as { latency?: number }).latency).toBe(LATENCY);
    // At MIX 100 a low-level impulse comes out LATENCY samples later.
    const x = new Float32Array(B * 2); x[100] = 0.01;
    const y = run(sat, { drive: 0, type: 1 }, x);
    let at = 0; for (let i = 0; i < y.length; i++) if (Math.abs(y[i]!) > Math.abs(y[at]!)) at = i;
    expect(Math.abs(at - (100 + LATENCY))).toBeLessThanOrEqual(1);
    expect(Math.abs(GROUP_DELAY - LATENCY)).toBeLessThanOrEqual(0.5);
  });

  it('THD rises with DRIVE, for every TYPE', () => {
    const thd = (set: Record<string, number>) => {
      const y = run(sat, set, sine(B * 24, 200, 0.5));
      const f = goertzel(y, 200, B * 8); let h = 0;
      for (let k = 2; k <= 12; k++) h += goertzel(y, 200 * k, B * 8) ** 2;
      return dB(Math.sqrt(h) / f);
    };
    for (const type of [0, 1, 2]) {
      const t = [0, 1 / 3, 2 / 3, 1].map((k) => thd({ type, drive: k * DRIVE_MAX }));
      console.log(`fx-saturate type ${type} THD at drive 0/⅓/⅔/max (${DRIVE_MAX} dB): ${t.map((v) => v.toFixed(1)).join(' / ')} dB`);
      for (let i = 1; i < t.length; i++) expect(t[i]!).toBeGreaterThan(t[i - 1]!);
    }
  });

  it('a partial MIX does not comb: the dry path lines up with the wet', () => {
    for (const hz of [2000, 6000, 11000]) {
      const y = run(sat, { drive: 0, type: 1, mix: 50 }, sine(B * 16, hz, 0.05));
      expect(Math.abs(dB(rms(y, B * 8, B * 16) / (0.05 * Math.SQRT1_2))), `${hz} Hz`).toBeLessThan(0.5);
    }
  });
});

describe('fx-transient', () => {
  /** A 220 Hz tone that starts at once and decays with a 150 ms time constant, after 100 ms of silence. */
  const hit = (() => { const x = new Float32Array(B * 60); const on = 4800; for (let i = on; i < x.length; i++) x[i] = 0.5 * Math.exp(-(i - on) / (0.15 * SR)) * Math.sin((2 * Math.PI * 220 * (i - on)) / SR); return { x, on }; })();

  it('ATTACK raises the onset; the sustain is left alone', () => {
    const dry = run(tr, {}, hit.x); const wet = run(tr, { attack: 100 }, hit.x);
    const on = hit.on; const ms = (t: number) => on + Math.round((t / 1000) * SR);
    const onset = dB(peak(wet, on, ms(8)) / peak(dry, on, ms(8)));
    const sustain = dB(rms(wet, ms(150), ms(300)) / rms(dry, ms(150), ms(300)));
    console.log(`fx-transient ATTACK +100: onset ${onset.toFixed(2)} dB, sustain ${sustain.toFixed(2)} dB`);
    expect(onset).toBeGreaterThan(3);
    expect(Math.abs(sustain)).toBeLessThan(0.75);
    const soft = dB(peak(run(tr, { attack: -100 }, hit.x), on, ms(8)) / peak(dry, on, ms(8)));
    expect(soft).toBeLessThan(-3);
  });

  it('SUSTAIN lifts or dries the tail', () => {
    const on = hit.on; const ms = (t: number) => on + Math.round((t / 1000) * SR);
    const dry = run(tr, {}, hit.x);
    const tail = (s: number) => dB(rms(run(tr, { sustain: s }, hit.x), ms(150), ms(300)) / rms(dry, ms(150), ms(300)));
    expect(tail(100)).toBeGreaterThan(2);
    expect(tail(-100)).toBeLessThan(-2);
  });

  it('a steady tone passes at about unity whatever the settings', () => {
    for (const set of [{ attack: 100 }, { sustain: 100 }, { attack: -100, sustain: -100 }]) {
      const y = run(tr, set, sine(B * 40, 220, 0.3));
      expect(Math.abs(dB(rms(y, B * 30, B * 40) / (0.3 * Math.SQRT1_2))), JSON.stringify(set)).toBeLessThan(0.75);
    }
  });
});
