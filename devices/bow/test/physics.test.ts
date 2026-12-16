import { describe, expect, it } from 'vitest';
import { DeviceSession } from '@wubl/device/verify';
import { definition, live } from '../src/device.ts';
import { acPitch, at, centroid, cents, dB, envelope, fx, harmonicity, harmonics, hz, mag, off, on, pitch, play, rms } from './util.ts';

/**
 * What the bow does, measured (LI-001 ch. 08). Each test names the behaviour it checks; levels are
 * relative, so the tests hold the shape of the behaviour rather than one tuning of it.
 */

const D3 = 50; const F3 = 53; const A3 = 57;
const steady = (x: Float64Array, a = 0.8, b = 1.3): number => dB(rms(x, at(a), at(b)));
const sd = (a: number[]): number => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };

describe('bow: the stick-slip interaction (§8.3)', () => {
  it('captures the string in Helmholtz motion across every family (no mode hopping)', () => {
    for (const [model, notes] of [[0, [55, 69, 83]], [1, [48, 62, 76]], [2, [36, 50, 64]], [3, [28, 40, 52]]] as const) {
      for (const note of notes) for (const vel of [0.3, 0.8]) {
        const t = play([on(0.05, note, vel), off(1.2, note)], 1.3, { model, vibrato: 0 });
        const h = harmonics(t.mono, at(0.6), at(0.5), hz(note), 4);
        // A string hopping to its second or third mode has the fundamental 25 dB or more below them.
        expect(Math.max(...h.slice(1)), `model ${model} note ${note} vel ${vel}`).toBeLessThan(25);
      }
    }
  }, 120_000);

  it('follows the §8.3 table: light contact breathes, excessive pressure turns rough', () => {
    const at50 = play([on(0.05, D3, 0.6), off(1.6, D3)], 1.7, { vibrato: 0 });
    const light = play([on(0.05, D3, 0.6), off(1.6, D3)], 1.7, { vibrato: 0, pressure: 0 });
    const heavy = play([on(0.05, D3, 0.6), off(1.6, D3)], 1.7, { vibrato: 0, pressure: 100 });
    const h = (t: { mono: Float64Array }) => harmonicity(t.mono, at(0.8), at(0.5), hz(D3));
    expect(h(light)).toBeLessThan(h(at50) - 10);
    expect(h(heavy)).toBeLessThan(h(at50) - 10);
  }, 30_000);

  it('is brighter near the bridge and softer over the fingerboard', () => {
    for (const note of [D3, A3]) {
      const c = (bowpos: number) => { const t = play([on(0.05, note, 0.6), off(1.6, note)], 1.7, { vibrato: 0, bowpos }); return { c: centroid(t.mono, at(0.8), at(0.5), hz(note)), l: steady(t.mono) }; };
      const bridge = c(0); const board = c(100);
      expect(bridge.c / board.c).toBeGreaterThan(1.15);
      expect(board.l).toBeLessThan(bridge.l);
    }
  }, 30_000);

  it('plays louder and brighter with DYNAMIC through the bow (speed, weight), over a wide range', () => {
    const lv = [10, 100].map((dynamic) => { const t = play([on(0.05, D3, 0.6), off(1.6, D3)], 1.7, { vibrato: 0, dynamic }); return { l: steady(t.mono), c: centroid(t.mono, at(0.8), at(0.5), hz(D3)) }; });
    expect(lv[1]!.l - lv[0]!.l).toBeGreaterThan(18);
    // Brighter from pp to mf (the corner sharpens as the bow speeds up and weighs in).
    for (const note of [D3, A3]) {
      const c = (dynamic: number) => { const t = play([on(0.05, note, 0.6), off(1.6, note)], 1.7, { vibrato: 0, dynamic }); return centroid(t.mono, at(0.8), at(0.5), hz(note)); };
      expect(c(70) / c(10)).toBeGreaterThan(1.2);
    }
  }, 30_000);

  it('never runs away: extreme settings stay finite and bounded', () => {
    for (const set of [{ pressure: 100, speed: 100, rosin: 100, bowpos: 0, dynamic: 100 }, { pressure: 0, speed: 0, rosin: 0, bowpos: 100, dynamic: 0 }, { tension: 100, damping: 0, ring: 100 }]) {
      const t = play([on(0.05, 36, 1), on(0.05, 43, 1), off(1, 36), off(1, 43), on(1.1, 84, 1), off(2, 84)], 2.2, set);
      let pk = 0; for (const x of t.mono) { expect(Number.isFinite(x)).toBe(true); pk = Math.max(pk, Math.abs(x)); }
      expect(pk).toBeLessThanOrEqual(1);
    }
  }, 30_000);
});

describe('bow: the bow and its state (§8.4)', () => {
  it('changes bow on a long note when the bow runs out, and reports it', () => {
    const t = play([on(0.05, D3, 0.6), off(8.05, D3)], 8.3, { vibrato: 0 });
    let changes = 0; for (let b = 1; b < t.dir.length; b++) if (t.dir[b] !== 0 && t.dir[b - 1] !== 0 && t.dir[b] !== t.dir[b - 1]) changes++;
    expect(changes).toBeGreaterThanOrEqual(2);
    expect(t.reports.filter((r) => r.kind === 'inferred' && /bow change/.test(r.detail)).length).toBe(changes);
    // The change is heard (a small dip) but the note goes on.
    const e = envelope(t.mono, 0.02);
    const mid = e.slice(Math.round(0.5 / 0.02), Math.round(7.8 / 0.02));
    expect(dB(Math.min(...mid))).toBeGreaterThan(dB(Math.max(...mid)) - 15);
  }, 30_000);

  it('alternates the bow from note to note, starts a phrase down-bow, and takes DIR when written', () => {
    const t = play([on(0.05, D3, 0.6), off(0.5, D3), on(0.55, D3, 0.6), off(1.0, D3), on(1.05, D3, 0.6), off(1.5, D3), on(3.0, D3, 0.6), off(3.4, D3)], 3.6, {});
    const d = (s: number) => t.dir[Math.floor(at(s) / 512)];
    expect([d(0.3), d(0.8), d(1.3)]).toEqual([1, -1, 1]);
    expect(d(3.2)).toBe(1);
    const u = play([fx(0.05, D3, 'dir', 2), on(0.05, D3, 0.6), off(0.5, D3)], 0.7, {});
    expect(u.dir[Math.floor(at(0.3) / 512)]).toBe(-1);
  }, 30_000);

  it('keeps the bow across note boundaries: the same note sounds different played again', () => {
    const a = play([on(0.05, D3, 0.6), off(0.5, D3), on(0.55, D3, 0.6), off(1.0, D3)], 1.2, {});
    const b = play([on(0.55, D3, 0.6), off(1.0, D3)], 1.2, {});
    let diff = 0; let pk = 0; for (let i = at(0.55); i < at(1.0); i++) { diff = Math.max(diff, Math.abs(a.mono[i]! - b.mono[i]!)); pk = Math.max(pk, Math.abs(b.mono[i]!)); }
    expect(diff / pk).toBeGreaterThan(0.1);
  }, 30_000);
});

describe('bow: the left hand (§8.5–8.6)', () => {
  it('slurs without a new attack: the finger moves and the bow goes on', () => {
    const leg = play([on(0.05, D3, 0.6), off(1.05, D3), on(1.0, F3, 0.6), off(2, F3)], 2.2, { vibrato: 0, legato: 100 });
    const det = play([on(0.05, D3, 0.6), off(0.98, D3), on(1.0, F3, 0.6), off(2, F3)], 2.2, { vibrato: 0, legato: 0 });
    const dip = (t: { mono: Float64Array }) => { const e = envelope(t.mono, 0.01); const before = dB(e[95]!); let m = 0; for (let i = 100; i < 125; i++) m = Math.min(m, dB(e[i]!) - before); return m; };
    expect(dip(leg)).toBeGreaterThan(-4);
    expect(dip(det)).toBeLessThan(-6);
    expect(leg.reports.some((r) => /slurred/.test(r.detail))).toBe(true);
    // The new pitch is there within 30 ms.
    expect(Math.abs(cents(acPitch(leg.mono, at(1.03), at(0.02), 120, 200), hz(F3)))).toBeLessThan(15);
  }, 30_000);

  it('slides only when asked (portamento is separate from legato)', () => {
    const run = (sld: number) => play([on(0.05, D3, 0.6), off(1.05, D3), fx(1.0, F3, 'sld', sld), on(1.0, F3, 0.6), off(2, F3)], 1.6, { vibrato: 0, legato: 100 });
    const mid = (t: { mono: Float64Array }) => cents(acPitch(t.mono, at(1.02), at(0.02), 120, 200), hz(D3));
    expect(mid(run(1))).toBeGreaterThan(280);
    const s = mid(run(2)); expect(s).toBeGreaterThan(20); expect(s).toBeLessThan(250);
  }, 30_000);

  it('crosses strings in a slur with the old string ringing on', () => {
    const t = play([on(0.05, D3, 0.6), off(1.05, D3), on(1.0, A3, 0.6), off(2, A3)], 2.2, { vibrato: 0, legato: 100 });
    const lv = (s: number, note: number) => dB(mag(t.mono, at(s), at(0.08), hz(note)));
    expect(lv(1.3, A3)).toBeGreaterThan(lv(0.9, A3) + 30);
    expect(lv(1.3, D3)).toBeGreaterThan(lv(1.3, A3) - 20);
  }, 30_000);

  it('follows VIBRATO automated during a held, stopped note (§8.10)', () => {
    const ev = [fx(0.05, D3, 'str', 3), on(0.05, D3, 0.5), off(4, D3)];
    const steps = Array.from({ length: 30 }, (_, i) => ({ t: at(0.5 + i * 0.1), kind: 'param' as const, id: 'vibrato', value: 5 + (75 * i) / 29 }));
    const t = play([...ev, ...steps], 4.2, { vibrato: 5 });
    const tr = (a: number, b: number) => { const o: number[] = []; for (let s = a; s < b; s += 0.02) o.push(cents(pitch(t.mono, at(s), at(0.04), hz(D3), 0.04), hz(D3))); return o; };
    expect(sd(tr(3.2, 3.9))).toBeGreaterThan(3 * sd(tr(0.6, 1.2)));
    expect(sd(tr(3.2, 3.9))).toBeGreaterThan(3);
  }, 30_000);

  it('delays the vibrato and lets it grow', () => {
    const t = play([on(0.05, A3, 0.6), off(3, A3)], 3.2, { vibrato: 80 });
    const tr: number[] = []; for (let s = 0.1; s < 2.9; s += 0.025) tr.push(cents(pitch(t.mono, at(s), at(0.04), hz(A3), 0.04), hz(A3)));
    expect(sd(tr.slice(0, 10))).toBeLessThan(sd(tr.slice(60)) / 3);
    expect(sd(tr.slice(60))).toBeGreaterThan(6);
  }, 30_000);
});

describe('bow: articulations (§8.7)', () => {
  it('plucks a pizzicato that dies away; arco sustains', () => {
    const pz = play([fx(0.05, D3, 'art', 7), on(0.05, D3, 0.7), off(1.5, D3)], 1.6, {});
    const ar = play([on(0.05, D3, 0.7), off(1.5, D3)], 1.6, {});
    expect(dB(rms(pz.mono, at(0.1), at(0.2))) - dB(rms(pz.mono, at(1.3), at(1.4)))).toBeGreaterThan(25);
    expect(Math.abs(dB(rms(ar.mono, at(0.5), at(0.6))) - dB(rms(ar.mono, at(1.3), at(1.4))))).toBeLessThan(6);
  }, 30_000);

  it('sounds a natural harmonic at its pitch', () => {
    const t = play([fx(0.05, 62, 'art', 9), on(0.05, 62, 0.6), off(1.5, 62)], 1.7, { vibrato: 0 });
    expect(Math.abs(cents(pitch(t.mono, at(0.6), at(0.4), hz(62), 0.03), hz(62)))).toBeLessThan(10);
  }, 30_000);

  it('bows a measured tremolo: many short strokes a second', () => {
    const t = play([fx(0.05, D3, 'art', 6), on(0.05, D3, 0.7), off(1.55, D3)], 1.6, { vibrato: 0 });
    const e = envelope(t.mono, 0.005).slice(40, 300);
    let dips = 0; for (let i = 2; i < e.length - 2; i++) if (e[i]! < e[i - 1]! && e[i]! <= e[i + 1]! && e[i]! < 0.8 * Math.max(e[i - 2]!, e[i + 2]!)) dips++;
    expect(dips / 1.3).toBeGreaterThan(8);
  }, 30_000);
});

describe('bow: sections (§8.8)', () => {
  it('divides an 8-note chord so every note is played, at every QUALITY', () => {
    const chord = [0, 3, 7, 10, 12, 15, 19, 22].map((i) => 55 + i);
    for (const quality of [0, 1]) {
      const s = new DeviceSession(definition, { params: { model: 7, quality } });
      s.block(512, chord.map((note) => ({ t: 0, kind: 'on' as const, note, vel: 0.8 })));
      for (let i = 0; i < 20; i++) s.block(512, []);
      const played = new Set(Array.from(live.note).slice(0, live.players));
      for (const n of chord) expect(played.has(n)).toBe(true);
    }
  }, 30_000);

  it('has independent players: staggered onsets loosen with SYNC, bows change at their own times', () => {
    // Tight players are all in within the first 20 ms; loose ones arrive over tens of ms.
    const early = (sync: number) => { const t = play([on(0.05, 67, 0.6), off(1.0, 67)], 1.2, { model: 4, sync }); return dB(rms(t.mono, at(0.05), at(0.07))) - dB(rms(t.mono, at(0.4), at(0.5))); };
    expect(early(100)).toBeGreaterThan(early(0) + 3);
    const s = new DeviceSession(definition, { params: { model: 4 } });
    const evs = [on(0.05, 67, 0.6), off(9, 67)];
    let apart = 0;
    for (let b = 0; b < Math.ceil(at(9) / 512); b++) {
      s.block(512, evs.filter((e) => e.t >= b * 512 && e.t < (b + 1) * 512));
      const d = Array.from(live.dir.slice(0, 4)); if (live.bowing[0] && new Set(d).size > 1) apart++;
    }
    expect(apart).toBeGreaterThan(0);
  }, 30_000);

  it('reports what it cannot play and how it adjusted (§13.2)', () => {
    expect(play([on(0.05, 30, 0.6), off(1, 30)], 1.2, { performer: 0 }).reports.some((r) => r.kind === 'infeasible')).toBe(true);
    expect(play([on(0.05, 30, 0.6), off(1, 30)], 1.2, { performer: 1 }).reports.some((r) => r.kind === 'adjusted')).toBe(true);
  }, 30_000);
});
