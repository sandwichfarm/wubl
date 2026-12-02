import { clamp, type ParamSpec } from '@wubl/device';
import { defineSynth, type VoiceCore } from '@wubl/op1/module';

/**
 * fm: four sine operators in one of eight topologies (phase modulation, as
 * classic "FM" chips do it). Operators 1..4 are the screen's cubes in
 * Q W E R colours (blue, ochre, white, red).
 *   Q FM AMT    the modulation index for every modulator (and the self-
 *               feedback of the top operator): from a pure tone to a snarl.
 *   W FREQ      one of ten operator ratio sets (op1:op2:op3:op4), from all
 *               unison through harmonic sets to an inharmonic bell set (9).
 *               Op1 always has ratio 1 (in topology 1, where op4 is the only
 *               carrier, ops 1 and 4 swap ratios), so the note stays in tune.
 *   E TOPOLOGY  how the operators connect, 1..8; see TOPOLOGIES below.
 *   R DETUNE    detunes the operators against each other (up to ±25 cents)
 *               and mirrors that on the right channel, so it also widens.
 *
 * Topologies (a → b: a modulates b; [c] carrier, heard). Rule used to read the
 * screen's layouts: an operator modulates the operator(s) drawn below it
 * that it lines up with; the lowest are the carriers.
 *   1  3 → 1, 3 → 2, 1 → 4, 2 → 4, [4]        (diamond: 3 on top, 4 at bottom)
 *   2  4 → 2 → 3 → 1, [1]                     (diagonal chain)
 *   3  2 → 3, 4 → 3, 3 → 1, [1]               (two into one, then down)
 *   4  2 → 3 → 1, 4 → 1, [1]                  (two branches into 1)
 *   5  [1] [2] [3] [4], each with self-feedback (one row: additive)
 *   6  4 → 1, 2 → 3, [1] [3]                  (two pairs, side by side)
 *   7  2 → 1, 3 → 1, 4 → 1, [1]               (three into one)
 *   8  2 → 1, 2 → 3, 4 → 1, 4 → 3, [1] [3]    (crossed pairs)
 * The guide gives only the labels (FM amount, frequency, topology, detune)
 * and the cube pictures; the routings, the ratio sets, the index range and
 * the feedback are inferred.
 */
export const params: readonly ParamSpec[] = [
  { id: 'amt', name: 'FM AMT', min: 0, max: 99, default: 48, step: 1 },
  { id: 'freq', name: 'FREQ', min: 0, max: 9, default: 4, step: 1 },
  { id: 'topo', name: 'TOPOLOGY', min: 1, max: 8, default: 4, step: 1 },
  { id: 'detune', name: 'DETUNE', min: 0, max: 99, default: 30, step: 1 },
];
export const T1 = ['amt', 'freq', 'topo', 'detune'] as const;

/** Operator ratio sets for FREQ 0..9 (op1, op2, op3, op4). */
export const RATIOS: readonly (readonly [number, number, number, number])[] = [
  [1, 1, 1, 1],
  [1, 2, 1, 1],
  [1, 2, 2, 1],
  [1, 1, 2, 3],
  [1, 2, 3, 1],
  [1, 3, 1, 4],
  [1, 4, 2, 1],
  [1, 0.5, 3, 7],
  [1, 5, 7, 2],
  [1, 1.41, 2.73, 3.62],
];

interface Topo { mods: readonly number[]; carriers: number; fb: number }
const bit = (...ops: number[]): number => ops.reduce((m, o) => m | (1 << (o - 1)), 0);
/** mods[i]: bitmask of operators modulating operator i+1. carriers, fb: bitmasks. */
export const TOPOLOGIES: readonly Topo[] = [
  { mods: [bit(3), bit(3), 0, bit(1, 2)], carriers: bit(4), fb: bit(3) },
  { mods: [bit(3), bit(4), bit(2), 0], carriers: bit(1), fb: bit(4) },
  { mods: [bit(3), 0, bit(2, 4), 0], carriers: bit(1), fb: bit(2, 4) },
  { mods: [bit(3, 4), 0, bit(2), 0], carriers: bit(1), fb: bit(2) },
  { mods: [0, 0, 0, 0], carriers: bit(1, 2, 3, 4), fb: bit(1, 2, 3, 4) },
  { mods: [bit(4), 0, bit(2), 0], carriers: bit(1, 3), fb: bit(2, 4) },
  { mods: [bit(2, 3, 4), 0, 0, 0], carriers: bit(1), fb: bit(4) },
  { mods: [bit(2, 4), 0, bit(2, 4), 0], carriers: bit(1, 3), fb: bit(2) },
];
/** Evaluation order per topology: modulators before what they modulate. */
const ORDERS: Int8Array[] = TOPOLOGIES.map((t) => {
  const done: number[] = [];
  while (done.length < 4) {
    for (let i = 0; i < 4; i++) {
      if (done.includes(i)) continue;
      let ready = true;
      for (let j = 0; j < 4; j++) if (t.mods[i]! & (1 << j) && !done.includes(j)) ready = false;
      if (ready) done.push(i);
    }
  }
  return Int8Array.from(done);
});

/** Per-operator detune direction (fixed, asymmetric so beats don't align). */
const SPREAD = [0, 1, -0.7, 0.45] as const;

const TN = 4096;
const SIN = new Float32Array(TN + 1);
for (let i = 0; i <= TN; i++) SIN[i] = Math.sin((2 * Math.PI * i) / TN);
/** sin(2π·c) for any c (cycles). */
function sinc(c: number): number {
  const f = (c - Math.floor(c)) * TN;
  const i = f | 0;
  const a = SIN[i]!;
  return a + (SIN[i + 1]! - a) * (f - i);
}

export const definition = defineSynth({
  name: 'fm',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  gain: 0.24,
  create(sr) {
    const p = { index: 0, topo: 3, freq: 4, cents: 0 };
    // per-op frequency multipliers (ratio × detune), left and right
    const mulL = new Float64Array(4); const mulR = new Float64Array(4);
    let norm = 1;
    const update = (): void => {
      const r = RATIOS[p.freq]!;
      for (let i = 0; i < 4; i++) {
        // the ratio-1 column always goes to a carrier: in topology 1 the only carrier is op4, so ops 1 and 4 swap ratios
        const ratio = p.topo === 0 && (i === 0 || i === 3) ? r[3 - i]! : r[i]!;
        mulL[i] = ratio * Math.pow(2, (SPREAD[i]! * p.cents) / 1200);
        mulR[i] = ratio * Math.pow(2, (-SPREAD[i]! * p.cents) / 1200);
      }
      let n = 0; for (let i = 0; i < 4; i++) if (TOPOLOGIES[p.topo]!.carriers & (1 << i)) n++;
      norm = 1 / Math.pow(n, 0.7);
    };
    update();

    /** One pass of the operator stack; returns the carrier sum. */
    function stack(ph: Float64Array, out: Float64Array, mul: Float64Array, inc: number): number {
      const t = TOPOLOGIES[p.topo]!; const order = ORDERS[p.topo]!;
      const idx = p.index;
      const fbAmt = t.carriers === 15 ? idx * 0.35 : idx * 0.12;
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const i = order[k]!;
        const m = t.mods[i]!;
        let pm = 0;
        if (m) for (let j = 0; j < 4; j++) if (m & (1 << j)) pm += out[j]!;
        pm *= idx;
        if (t.fb & (1 << i)) pm += out[i]! * fbAmt;
        const y = sinc(ph[i]! + pm);
        out[i] = y;
        if (t.carriers & (1 << i)) sum += y;
        let q = ph[i]! + inc * mul[i]!; if (q >= 1) q -= Math.floor(q); ph[i] = q;
      }
      return sum * norm;
    }

    class Voice implements VoiceCore {
      readonly phL = new Float64Array(4); readonly phR = new Float64Array(4);
      readonly oL = new Float64Array(4); readonly oR = new Float64Array(4);
      first = true;
      start(_vel: number, _hz: number, retrig: boolean): void {
        if (!retrig) return;
        // start a quarter cycle in, so the carriers begin at their peak
        this.phL.fill(0.25); this.phR.fill(0.25); this.oL.fill(0); this.oR.fill(0);
        this.first = true;
      }
      tick(hz: number, o: Float32Array): void {
        const inc = hz / sr;
        const l = stack(this.phL, this.oL, mulL, inc);
        // no detune: both sides are the same, so compute once
        let r = l;
        if (p.cents > 0) r = stack(this.phR, this.oR, mulR, inc);
        else { this.phR.set(this.phL); this.oR.set(this.oL); }
        o[0] = l; o[1] = r;
        if (this.first) { this.first = false; if (o[0] === 0) o[0] = 1e-3; if (o[1] === 0) o[1] = 1e-3; }
      }
    }
    return {
      param(id, v) {
        const u = clamp(v / 99, 0, 1);
        if (id === 'amt') p.index = u * u * 1.6; // modulation index, in cycles (≈ 0..10 rad)
        else if (id === 'freq') p.freq = clamp(Math.round(v), 0, RATIOS.length - 1);
        else if (id === 'topo') p.topo = clamp(Math.round(v) - 1, 0, 7);
        else if (id === 'detune') p.cents = u * 25;
        update();
      },
      voice: () => new Voice(),
    };
  },
});
