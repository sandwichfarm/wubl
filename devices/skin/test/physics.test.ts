import { describe, expect, it } from 'vitest';
import { AcousticIdentity } from '@wubl/device';
import { MEMBRANE } from '../src/dsp.ts';
import { Drum, type DrumConfig } from '../src/membrane.ts';
import { Cymbal } from '../src/metal.ts';
import { Particles } from '../src/objects.ts';
import { V } from '../src/params.ts';
import { SR, argmax, at, centroid, dB, energy, mag, off, on, param, play, rms, strongest } from './util.ts';

const id = () => new AcousticIdentity(42, 'test');
const N = (v: number) => 36 + v;
const tomCfg: DrumConfig = { inch: 13, f01: 100, depth: 9, metal: 0, t60: 1, damp: 0, reso: 0, air: 0, body: 0, dull: 0.2, modes: 24 };

/** Strike a lone drum and record its head. */
function drum(cfg: DrumConfig, strikes: { t: number; energy: number; hardness?: number; contactMs?: number; r: number; area?: number; bury?: number }[], seconds: number, part: 'head' | 'wire' | 'all' = 'head'): Float64Array {
  const d = new Drum(SR, id, 'probe');
  d.configure(cfg);
  const x = new Float64Array(at(seconds));
  let k = 0;
  for (let i = 0; i < x.length; i++) {
    while (k < strikes.length && at(strikes[k]!.t) === i) { const s = strikes[k++]!; d.strike({ energy: s.energy, hardness: s.hardness ?? 0.8, contactMs: s.contactMs ?? 0.7, r: s.r, area: s.area ?? 0.01, bury: s.bury }); }
    const y = d.process(0, 0);
    const w = d.wiresProcess(0);
    x[i] = part === 'head' ? d.head : part === 'wire' ? w : y + w;
  }
  return x;
}

describe('skin: membranes (§11.3, §11.4)', () => {
  it('a centre strike excites only the axisymmetric modes; off-centre reaches the (1,1) mode', () => {
    const f11 = 100 * MEMBRANE[1]!.j / MEMBRANE[0]!.j;
    const centre = drum(tomCfg, [{ t: 0, energy: 0.7, r: 0 }], 0.5);
    const side = drum(tomCfg, [{ t: 0, energy: 0.7, r: 0.5 }], 0.5);
    const rel = (x: Float64Array) => mag(x, at(0.05), at(0.4), strongest(x, at(0.05), at(0.4), f11 * 0.97, f11 * 1.03)) / mag(x, at(0.05), at(0.4), strongest(x, at(0.05), at(0.4), 97, 103));
    console.log(`(1,1)/(0,1): centre ${dB(rel(centre)).toFixed(1)} dB, half radius ${dB(rel(side)).toFixed(1)} dB`);
    expect(dB(rel(side)) - dB(rel(centre))).toBeGreaterThan(25);
  });

  it('modes sit at the circular membrane ratios (1 : 1.59 : 2.14 : 2.30), lowered towards harmonic by air loading', () => {
    const x = drum(tomCfg, [{ t: 0, energy: 0.7, r: 0.62 }], 0.8);
    for (const k of [1, 2, 3]) {
      const want = 100 * MEMBRANE[k]!.j / MEMBRANE[0]!.j;
      const got = strongest(x, at(0.1), at(0.6), want * 0.97, want * 1.03, 0.25);
      expect(Math.abs(got / want - 1)).toBeLessThan(0.012);
    }
    const loaded = drum({ ...tomCfg, air: 1 }, [{ t: 0, energy: 0.7, r: 0.62 }], 0.8);
    const r11 = strongest(loaded, at(0.1), at(0.6), 120, 165, 0.25) / 100;
    console.log(`(1,1) ratio, air loaded: ${r11.toFixed(3)} (free 1.593)`);
    expect(r11).toBeLessThan(1.4);
  });

  it('a hand or a soft mallet spreads less energy into the high modes than a stick tip', () => {
    const stick = drum(tomCfg, [{ t: 0, energy: 0.7, r: 0.4, hardness: 0.85, contactMs: 0.7, area: 0.01 }], 0.4);
    const hand = drum(tomCfg, [{ t: 0, energy: 0.7, r: 0.4, hardness: 0.08, contactMs: 4.5, area: 0.22 }], 0.4);
    const cs = centroid(stick, 0, at(0.15), 4000); const ch = centroid(hand, 0, at(0.15), 4000);
    console.log(`centroid: stick ${cs.toFixed(0)} Hz, hand ${ch.toFixed(0)} Hz`);
    expect(cs).toBeGreaterThan(ch * 1.25);
  });

  it('a strong strike starts sharp and settles (tension modulation), a soft one barely moves', () => {
    const drift = (e: number) => {
      const x = drum({ ...tomCfg, t60: 1.5 }, [{ t: 0, energy: e, r: 0.2 }], 1);
      const early = strongest(x, at(0.005), at(0.06), 95, 115, 0.1); const late = strongest(x, at(0.5), at(0.3), 95, 115, 0.1);
      return 1200 * Math.log2(early / late);
    };
    const hard = drift(1); const soft = drift(0.15);
    console.log(`pitch fall: hard ${hard.toFixed(1)} cents, soft ${soft.toFixed(1)} cents`);
    expect(hard).toBeGreaterThan(8);
    expect(hard).toBeLessThan(150);
    expect(soft).toBeLessThan(hard / 3);
  });

  it('a re-strike adds to the motion already there', () => {
    const one = drum(tomCfg, [{ t: 0.2, energy: 0.5, r: 0.3 }], 0.6);
    const two = drum(tomCfg, [{ t: 0, energy: 0.5, r: 0.3 }, { t: 0.2, energy: 0.5, r: 0.3 }], 0.6);
    let d = 0; for (let i = at(0.2); i < at(0.6); i++) d += (two[i]! - one[i]!) ** 2;
    console.log(`re-strike over the ring differs from a fresh one by ${dB(Math.sqrt(d / energy(one, at(0.2), at(0.6)))).toFixed(1)} dB`);
    expect(d / energy(one, at(0.2), at(0.6))).toBeGreaterThan(0.005);
  });

  it('snare wires: barely engaged by a soft stroke, dense under a hard one, continuously in between; none when off', () => {
    const snare: DrumConfig = { inch: 14, f01: 200, depth: 5.5, metal: 0.1, t60: 0.5, damp: 0.3, reso: 1, air: 0.6, body: 0.5, dull: 0.3, modes: 16, wires: 0.6, rim: 1 };
    const ratio = (e: number) => { const w = drum(snare, [{ t: 0, energy: e, r: 0.3 }], 0.4, 'wire'); const h = drum(snare, [{ t: 0, energy: e, r: 0.3 }], 0.4, 'head'); return energy(w, 0, w.length) / energy(h, 0, h.length); };
    const rs = [0.05, 0.2, 0.5, 0.9].map(ratio);
    console.log(`wire/head energy by stroke: ${rs.map((r) => dB(Math.sqrt(r)).toFixed(1)).join(', ')} dB`);
    expect(rs[0]!).toBeLessThan(rs[3]! / 10);
    for (let i = 1; i < rs.length; i++) expect(rs[i]!).toBeGreaterThan(rs[i - 1]!);
    const off = drum({ ...snare, wires: 0 }, [{ t: 0, energy: 0.9, r: 0.3 }], 0.4, 'wire');
    expect(energy(off, 0, off.length)).toBe(0);
  });
});

describe('skin: kick (§11.5)', () => {
  it('a buried beater damps the head; a rebounding one lets it ring', () => {
    const tail = (rebound: number) => { const { mono } = play([on(0, N(V.KICK), 0.8)], 1, { rebound }); return rms(mono, at(0.15), at(0.5)); };
    const buried = tail(0); const free = tail(100);
    console.log(`kick tail: buried ${dB(buried).toFixed(1)} dB, rebound ${dB(free).toFixed(1)} dB`);
    expect(dB(free) - dB(buried)).toBeGreaterThan(4);
  });
  it('a wooden beater is brighter than soft felt; a soft mallet darker still', () => {
    // The share of the first 40 ms above 1 kHz: the beater's click.
    const c = (b: number) => { const { mono } = play([on(0, N(V.KICK), 0.8)], 0.3, { kick_beater: b, mic_room: 0 }); let hi = 0; let all = 0; for (let f = 40; f < 8000; f += 40) { const m = mag(mono, 0, at(0.04), f) ** 2; all += m; if (f > 1000) hi += m; } return hi / all; };
    const felt = c(1); const wood = c(3); const mallet = c(5);
    console.log(`kick click share: soft felt ${dB(Math.sqrt(felt)).toFixed(1)}, wood ${dB(Math.sqrt(wood)).toFixed(1)}, mallet ${dB(Math.sqrt(mallet)).toFixed(1)} dB`);
    expect(wood).toBeGreaterThan(felt * 2);
    expect(mallet).toBeLessThan(felt);
  });
  it('the kick sits in the low end, at its tuning, not a sub oscillator', () => {
    const { mono } = play([on(0, N(V.KICK), 0.7)], 0.6, { mic_room: 0, mic_oh: 0 });
    const f = strongest(mono, at(0.02), at(0.3), 30, 200, 0.5);
    console.log(`kick fundamental ${f.toFixed(1)} Hz`);
    expect(f).toBeGreaterThan(45); expect(f).toBeLessThan(90);
  });
});

describe('skin: hi-hat, one instrument (§11.9)', () => {
  it('OPEN lengthens a closed stroke continuously', () => {
    // Decay time: until the 10 ms level stays 40 dB below its peak.
    const t40 = (open: number) => {
      const { mono } = play([on(0, N(V.CH), 0.7)], 2, { open, mic_room: 0 });
      const lv: number[] = []; for (let t = 0; t < 2; t += 0.01) lv.push(dB(rms(mono, at(t), at(t + 0.01))));
      const pk = Math.max(...lv); let last = 0; lv.forEach((v, i) => { if (v > pk - 40) last = i; });
      return (last + 1) * 0.01;
    };
    const d = [0, 15, 30, 50, 80].map(t40);
    console.log(`CH decay (−40 dB) by OPEN 0/15/30/50/80: ${d.map((x) => x.toFixed(2)).join(', ')} s`);
    for (let i = 1; i < d.length; i++) expect(d[i]!).toBeGreaterThan(d[i - 1]!);
    expect(d[4]!).toBeGreaterThan(d[0]! * 5);
  });
  it('a closed stroke (or the pedal) chokes an open hat', () => {
    const open = play([on(0, N(V.OH), 0.8)], 1).mono;
    const ch = play([on(0, N(V.OH), 0.8), on(0.3, N(V.CH), 0.01)], 1).mono;
    const ph = play([on(0, N(V.OH), 0.8), on(0.3, N(V.PH), 0.5)], 1).mono;
    const after = (x: Float64Array) => rms(x, at(0.45), at(0.9));
    console.log(`OH tail ${dB(after(open)).toFixed(1)}, closed by CH ${dB(after(ch)).toFixed(1)}, by pedal ${dB(after(ph)).toFixed(1)} dB`);
    expect(dB(after(open)) - dB(after(ch))).toBeGreaterThan(20);
    expect(dB(after(open)) - dB(after(ph))).toBeGreaterThan(20);
  });
  it('the pedal alone sounds (the chick), harder when stamped', () => {
    const soft = play([on(0, N(V.PH), 0.2)], 0.3).mono; const hard = play([on(0, N(V.PH), 1)], 0.3).mono;
    expect(rms(soft, 0, at(0.1))).toBeGreaterThan(0);
    expect(rms(hard, 0, at(0.1))).toBeGreaterThan(rms(soft, 0, at(0.1)) * 1.5);
  });
  it('opening over a pattern lengthens its strokes, stroke by stroke', () => {
    const evs = [] as ReturnType<typeof on>[];
    for (let i = 0; i < 16; i++) { evs.push(param(i * 0.25 - 0.001 + 0.002, 'open', (i / 15) * 70)); evs.push(on(i * 0.25 + 0.002, N(V.CH), 0.6)); }
    const { mono } = play(evs.sort((a, b) => a.t - b.t), 4.3);
    // Each stroke's ring relative to its own attack.
    const e = [0, 5, 10, 15].map((i) => rms(mono, at(i * 0.25 + 0.12), at(i * 0.25 + 0.24)) / rms(mono, at(i * 0.25), at(i * 0.25 + 0.03)));
    console.log(`ring/attack across the opening: ${e.map((x) => dB(x).toFixed(1)).join(', ')} dB`);
    for (let i = 1; i < e.length; i++) expect(e[i]!).toBeGreaterThan(e[i - 1]!);
  });
});

describe('skin: cymbals (§11.8)', () => {
  const cym = (strikes: { t: number; e: number; region: number; hardness?: number }[], seconds: number, choke = -1) => {
    const c = new Cymbal(SR, 64, id, 'probe');
    c.configure({ inch: 20, bright: 0.4, t60: 5, bell: 0.4, trash: 0.1, modes: 64 });
    const x = new Float64Array(at(seconds)); let k = 0;
    for (let i = 0; i < x.length; i++) {
      while (k < strikes.length && at(strikes[k]!.t) === i) { const s = strikes[k++]!; c.strike({ energy: s.e, hardness: s.hardness ?? 0.8, region: s.region, seed: 7 + k }); }
      if (i === at(choke)) c.choke(0.8, 3);
      x[i] = c.process();
    }
    return x;
  };
  it('moving from the bell through the bow to the edge redistributes energy continuously', () => {
    // The share of the sound below 3 kHz, at 4 Hz steps (5 Hz resolution) (the modes are sparse).
    const lowShare = (region: number) => { const x = cym([{ t: 0, e: 0.7, region }], 0.5); let lo = 0; let all = 0; for (let f = 150; f < 12000; f += 4) { const m = mag(x, at(0.02), at(0.2), f) ** 2; all += m; if (f < 3000) lo += m; } return lo / all; };
    const s = [0.05, 0.5, 0.95].map(lowShare);
    console.log(`share below 3 kHz, bell / bow / edge: ${s.map((v) => v.toFixed(3)).join(', ')}`);
    // The bell is its own sound (its low partials); the edge reaches the low, flexible modes more than the bow.
    expect(s[0]!).toBeGreaterThan(s[1]! * 1.15);
    expect(s[2]!).toBeGreaterThan(s[1]!);
  }, 30_000);
  it('a roll of even strokes builds on the ringing cymbal to a level well above one stroke', () => {
    const roll = cym(Array.from({ length: 12 }, (_, i) => ({ t: i * 0.08, e: 0.25, region: 0.9, hardness: 0.1 })), 1.2);
    const one = cym([{ t: 0, e: 0.25, region: 0.9, hardness: 0.1 }], 0.2);
    const single = rms(one, at(0.01), at(0.07));
    const lvl = [1, 5, 11].map((i) => rms(roll, at(i * 0.08 + 0.01), at(i * 0.08 + 0.07)));
    console.log(`one stroke ${dB(single).toFixed(1)} dB; roll after 2, 6, 12 strokes: ${lvl.map((v) => dB(v).toFixed(1)).join(', ')} dB`);
    expect(lvl[0]!).toBeGreaterThan(single * 1.15);
    expect(lvl[1]!).toBeGreaterThan(single * 1.4);
    expect(lvl[2]!).toBeGreaterThan(single * 1.4);
  });
  it('the wash blooms after the strike rather than starting at full level', () => {
    const c = new Cymbal(SR, 64, id, 'probe');
    c.configure({ inch: 18, bright: 0.5, t60: 4, bell: 0.3, trash: 0.3, modes: 64 });
    c.strike({ energy: 0.9, hardness: 0.8, region: 0.95, seed: 1 });
    const w: number[] = [];
    for (let i = 0; i < at(0.3); i++) { c.process(); if (i === at(0.003) || i === at(0.08)) w.push((c as unknown as { wash: number }).wash); }
    console.log(`wash at 3 ms ${w[0]!.toExponential(2)}, at 80 ms ${w[1]!.toExponential(2)}`);
    expect(w[1]!).toBeGreaterThan(w[0]! * 3);
  });
  it('a choke damps it within a fraction of a second (with the hand\'s contact)', () => {
    const free = cym([{ t: 0, e: 0.8, region: 0.9 }], 1.2); const choked = cym([{ t: 0, e: 0.8, region: 0.9 }], 1.2, 0.4);
    const drop = dB(rms(free, at(0.7), at(1.1))) - dB(rms(choked, at(0.7), at(1.1)));
    console.log(`choke: ${drop.toFixed(1)} dB quieter 0.3 s later`);
    expect(drop).toBeGreaterThan(30);
  });
  it('a held swell grows until released', () => {
    const { mono } = play([on(0, N(V.SWELL), 0.9), off(3, N(V.SWELL))], 3.5);
    const lv = [0.3, 1.2, 2.6].map((t) => rms(mono, at(t), at(t + 0.2)));
    console.log(`swell: ${lv.map((v) => dB(v).toFixed(1)).join(', ')} dB`);
    expect(lv[1]!).toBeGreaterThan(lv[0]! * 2); expect(lv[2]!).toBeGreaterThan(lv[1]!);
  });
});

describe('skin: particles and brushes (§11.10, §11.7)', () => {
  const shake = (moves: { t: number; a: number; dir: number }[], seconds: number) => {
    const p = new Particles(SR, id, 'probe');
    p.configure({ grains: 0.6, size: 0.6, shell: 0.2 });
    const x = new Float64Array(at(seconds)); let k = 0;
    for (let i = 0; i < x.length; i++) { while (k < moves.length && at(moves[k]!.t) === i) { const m = moves[k++]!; p.move(m.a, 0.12, m.dir, 11 + k); } x[i] = p.process(); }
    return x;
  };
  it('the particles reach the wall after the hand starts moving: the accent is late', () => {
    const x = shake([{ t: 0, a: 0.8, dir: 1 }], 0.4);
    const pk = argmax(x, 0, at(0.3)) / SR * 1000;
    console.log(`shaker accent ${pk.toFixed(1)} ms after the movement starts`);
    expect(pk).toBeGreaterThan(8); expect(pk).toBeLessThan(150);
  });
  it('a movement carries momentum into the next, and its return differs', () => {
    const fresh = shake([{ t: 0.3, a: 0.6, dir: -1 }], 0.6);
    const after = shake([{ t: 0, a: 0.6, dir: 1 }, { t: 0.3, a: 0.6, dir: -1 }], 0.6);
    let d = 0; for (let i = at(0.3); i < at(0.6); i++) d += (after[i]! - fresh[i]!) ** 2;
    expect(d / energy(fresh, at(0.3), at(0.6))).toBeGreaterThan(0.1);
  });
  it('a held sweep keeps sounding with the pressure given and stops when lifted', () => {
    const { mono } = play([on(0, N(V.SWEEP), 0.7), off(2, N(V.SWEEP))], 3, { mic_room: 0 });
    const soft = play([on(0, N(V.SWEEP), 0.25), off(2, N(V.SWEEP))], 3, { mic_room: 0 }).mono;
    expect(rms(mono, at(0.5), at(1.9))).toBeGreaterThan(0);
    expect(rms(mono, at(0.5), at(1.9))).toBeGreaterThan(rms(soft, at(0.5), at(1.9)) * 1.6);
    expect(rms(mono, at(2.6), at(3))).toBeLessThan(rms(mono, at(0.5), at(1.9)) * 0.01);
  });
  it('brush taps and sticks differ: a spread of contacts, not a softer stick', () => {
    const stick = play([on(0, N(V.SNARE), 0.6)], 0.3, { mic_room: 0, sticks: 1 }).mono;
    const brush = play([on(0, N(V.BRUSH), 0.6)], 0.3, { mic_room: 0 }).mono;
    // The brush's attack is spread over milliseconds: its peak comes later.
    expect(argmax(brush, 0, at(0.05))).toBeGreaterThan(argmax(stick, 0, at(0.05)));
  });
});

describe('skin: kit coupling (§11.14)', () => {
  it('a kick buzzes the snare wires and moves the toms only when coupling is up', () => {
    const hi = (coupling: number) => { const { mono } = play([on(0, N(V.KICK), 1)], 0.6, { coupling, mic_room: 0 }); let e = 0; for (let f = 3000; f < 9000; f += 100) e += mag(mono, at(0.03), at(0.25), f) ** 2; return e; };
    const clean = hi(0); const lively = hi(100);
    console.log(`kick's 3–9 kHz energy: coupling 0 ${dB(Math.sqrt(clean)).toFixed(1)}, 100 ${dB(Math.sqrt(lively)).toFixed(1)} dB`);
    expect(lively).toBeGreaterThan(clean * 2);
  });
});
