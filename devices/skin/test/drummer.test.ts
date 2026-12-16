import { describe, expect, it } from 'vitest';
import { AcousticIdentity } from '@wubl/device';
import { Drummer, checkPerformance, type DrummerSettings, type Hit, type Stroke } from '../src/drummer.ts';
import { V } from '../src/params.ts';
import { definition, createSkin } from '../src/device.ts';
import { renderDevice } from '@wubl/device/verify';

const SR = 48000;
const BPM = 90;
const SIX = (60 / BPM / 4) * SR;
const base: DrummerSettings = { performer: 0, auto: 1, pocket: 40, swing: 0, energy: 50, movement: 50, life: 50, touch: 0, dominant: 0, rebound: 60, grip: 50, accent: 50 };
const mode = (performer: number): DrummerSettings => ({ ...base, performer });

let seed = 1;
const hit = (six: number, voice: number, vel = 0.7, extra: Partial<Hit> = {}): Hit => ({ frame: Math.round(six * SIX), voice, vel, art: 0, pos: 0, hand: 0, path: 0, seed: seed++, phraseMs: (six * SIX * 1000) / SR, ...extra });

/** A two-bar groove: hats on eighths, kick 1 and the "and" of 3, snare 2 and 4, a ghost or two. */
function groove(bars = 2): Hit[] {
  const out: Hit[] = [];
  for (let b = 0; b < bars; b++) {
    const o = b * 16;
    for (let i = 0; i < 16; i += 2) out.push(hit(o + i, V.CH, 0.6));
    out.push(hit(o, V.KICK, 0.8), hit(o + 10, V.KICK, 0.7));
    out.push(hit(o + 4, V.SNARE, 0.8), hit(o + 12, V.SNARE, 0.8));
    out.push(hit(o + 7, V.SNARE, 0.2), hit(o + 15, V.SNARE, 0.22));
  }
  return out;
}
/** Too much for two hands: hat, snare and two toms at once, plus a hand asked to move faster than it can. */
function impossible(): Hit[] {
  return [
    hit(0, V.CH), hit(0, V.SNARE), hit(0, V.TOM), hit(0, V.HTOM),
    hit(4, V.RIDE, 0.7, { hand: 1 }), { ...hit(4, V.CRASH, 0.7, { hand: 1 }) },
    hit(8, V.SNARE), hit(8.15, V.SNARE), hit(8.3, V.TOM),
    hit(12, V.KICK), hit(12.1, V.KICK),
  ];
}

describe('skin: the drummer (§11.11–§11.13), checked without rendering', () => {
  it('FREE plays everything written and adjusts nothing: what cannot be played is reported infeasible', () => {
    const { strokes, report } = checkPerformance(impossible(), mode(0), BPM);
    expect(strokes.every((s) => !s.dropped)).toBe(true);
    expect(report.summary.adjusted).toBe(0);
    expect(report.summary.infeasible).toBeGreaterThan(0);
    for (const e of report.entries.filter((e) => e.kind === 'infeasible')) expect(e.suggestion, e.detail).toBeTruthy();
  });

  it('ASSIST fixes the minor problems and reports each; HUMAN fixes them all; every change has an entry', () => {
    for (const m of [1, 2]) {
      const { strokes, report } = checkPerformance(impossible(), mode(m), BPM);
      const changes = strokes.filter((s) => s.dropped).length;
      const adjusted = report.entries.filter((e) => e.kind === 'adjusted');
      expect(adjusted.length).toBeGreaterThanOrEqual(changes);
      expect(adjusted.length).toBeGreaterThan(0);
      for (const e of adjusted) { expect(e.mode).toBe(m === 1 ? 'ASSIST' : 'HUMAN'); expect(e.frame).toBeTypeOf('number'); expect(e.bar).toBeUndefined(); }
      if (m === 2) { expect(report.summary.infeasible).toBe(0); expect(adjusted.every((e) => !/as written/.test(e.detail))).toBe(true); }
      console.log(`${m === 1 ? 'ASSIST' : 'HUMAN'}: ${report.entries.map((e) => `${e.kind}: ${e.detail}`).join(' | ')}`);
    }
    const assist = checkPerformance(impossible(), mode(1), BPM).report;
    expect(assist.summary.infeasible).toBeGreaterThan(0);
  });

  it('a playable groove needs no adjustment in any mode, and its readings are reported once', () => {
    for (const m of [0, 1, 2]) {
      const { report, strokes } = checkPerformance(groove(4), mode(m), BPM);
      expect(report.summary.adjusted + report.summary.infeasible).toBe(0);
      expect(strokes.some((s) => s.art === 'GHOST')).toBe(true);
      expect(report.entries.filter((e) => e.kind === 'inferred' && /ghost/.test(e.detail)).length).toBe(1);
    }
  });

  it('timing: delays only, never on the phrase\'s first stroke; the snare sits behind the kick and hat in the pocket', () => {
    const { strokes } = checkPerformance(groove(8), base, BPM);
    expect(strokes.every((s) => s.delay >= 0)).toBe(true);
    expect(strokes[0]!.delay).toBe(0);
    const mean = (v: number, art?: string) => { const d = strokes.filter((s) => s.voice === v && (!art || s.art === art)).map((s) => (s.delay * 1000) / SR); return d.reduce((a, b) => a + b, 0) / d.length; };
    const snare = mean(V.SNARE, 'AUTO'); const kick = mean(V.KICK); const hat = mean(V.CH);
    console.log(`mean lateness at POCKET 40: kick ${kick.toFixed(1)} ms, hat ${hat.toFixed(1)} ms, snare backbeat ${snare.toFixed(1)} ms`);
    expect(snare - kick).toBeGreaterThan(6);
    expect(snare - hat).toBeGreaterThan(5);
    expect(snare).toBeLessThan(30);
    // POCKET 0: none of the lean, only the small human spread.
    const flat = checkPerformance(groove(8), { ...base, pocket: 0 }, BPM).strokes;
    const sn0 = flat.filter((s) => s.voice === V.SNARE && s.art === 'AUTO').map((s) => (s.delay * 1000) / SR);
    expect(sn0.reduce((a, b) => a + b, 0) / sn0.length).toBeLessThan(snare - 6);
  });

  it('PLAIN and AUTO OFF play literally: no delay, no inferred articulation', () => {
    const plain = checkPerformance(groove(2).map((h) => ({ ...h, art: 17 })), base, BPM);
    expect(plain.strokes.every((s) => s.delay === 0 && s.art === 'AUTO')).toBe(true);
    const off = checkPerformance(groove(2), { ...base, auto: 0 }, BPM);
    expect(off.strokes.every((s) => s.art === 'AUTO')).toBe(true);
    expect(off.report.summary.inferred).toBe(0);
  });

  it('hands: the hat on the dominant hand, the backbeat on the other; a left-handed drummer mirrors it', () => {
    const r = checkPerformance(groove(2), base, BPM).strokes;
    expect(r.filter((s) => s.voice === V.CH).every((s) => s.limb === 'RH')).toBe(true);
    expect(r.filter((s) => s.voice === V.SNARE).every((s) => s.limb === 'LH')).toBe(true);
    expect(r.filter((s) => s.voice === V.KICK).every((s) => s.limb === 'RF')).toBe(true);
    const l = checkPerformance(groove(2), { ...base, dominant: 1 }, BPM).strokes;
    expect(l.filter((s) => s.voice === V.CH).every((s) => s.limb === 'LH')).toBe(true);
  });

  it('the same notes give the same strokes (stable), and editing one leaves the others alone', () => {
    seed = 1; const a = checkPerformance(groove(4), base, BPM).strokes;
    seed = 1; const b = checkPerformance(groove(4), base, BPM).strokes;
    expect(b).toEqual(a);
    seed = 1; const g = groove(4); g[20] = { ...g[20]!, vel: 0.95 };
    const c = checkPerformance(g, base, BPM).strokes;
    let diff = 0; for (let i = 0; i < a.length; i++) if (JSON.stringify(a[i]) !== JSON.stringify(c[i])) diff++;
    expect(diff).toBeLessThanOrEqual(2);
  });
});

describe('skin: the drummer in the device', () => {
  it('live input (not playing) is never delayed: the onset lands on the written frame', () => {
    const r = renderDevice(definition, [{ t: 4800, kind: 'on', note: 36 + V.SNARE, vel: 0.8 }], { seconds: 0.3, params: { pocket: 100 } });
    let first = -1; for (let i = 0; i < r.L.length; i++) if (r.L[i] !== 0 || r.R[i] !== 0) { first = i; break; }
    expect(first).toBe(4800);
  });

  it('live input, PLAIN notes and a phrase\'s first stroke never move, even in HUMAN when a limb is late', () => {
    const d = new Drummer(SR, () => new AcousticIdentity(42, 'skin'));
    const human = mode(2);
    const strokes: Stroke[] = [];
    // The same hand asked for SNARE then TOM 50 ms apart, several times, as live input.
    for (let k = 0; k < 4; k++) {
      const f = k * SR;
      strokes.push(...d.resolve([hit(0, V.SNARE, 0.8, { frame: f, hand: 2, phraseMs: 1000 * k + 10 })], human, BPM, false));
      strokes.push(...d.resolve([hit(0, V.TOM, 0.8, { frame: f + 2400, hand: 2, phraseMs: 1000 * k + 60 })], human, BPM, false));
    }
    expect(strokes.every((s) => s.delay === 0)).toBe(true);
    const adj = d.player.report.report().entries.filter((e) => e.kind === 'adjusted');
    expect(adj.length).toBeGreaterThan(0);
    for (const e of adj) expect(e.detail).toMatch(/on time but softer/);
    // Scheduled, the same notes wait for the hand.
    const d2 = new Drummer(SR, () => new AcousticIdentity(42, 'skin'));
    d2.resolve([hit(0, V.SNARE, 0.8, { frame: SR, hand: 2, phraseMs: 500 })], human, BPM, true);
    const late = d2.resolve([hit(0, V.TOM, 0.8, { frame: SR + 2400, hand: 2, phraseMs: 550, art: 17 })], human, BPM, true);
    expect(late[0]!.delay).toBe(0); // PLAIN
    const d3 = new Drummer(SR, () => new AcousticIdentity(42, 'skin'));
    d3.resolve([hit(0, V.SNARE, 0.8, { frame: SR, hand: 2, phraseMs: 500 })], { ...human, pocket: 0, life: 0 }, BPM, true);
    const waits = d3.resolve([hit(0, V.TOM, 0.8, { frame: SR + 2400, hand: 2, phraseMs: 550 })], { ...human, pocket: 0, life: 0 }, BPM, true);
    expect(waits[0]!.delay).toBeGreaterThan(0);
  });

  it('reports reach the device\'s collector, in HUMAN, for an impossible chord', () => {
    const p = createSkin(SR);
    p.param('performer', 2);
    for (const n of [V.CH, V.SNARE, V.TOM, V.HTOM]) p.noteOn(36 + n, 0.7);
    const out = new Float32Array(256 * 2);
    p.render(out, 0, 256, { frame: 0, playing: true, bpm: 90 } as never);
    const rep = p.reports.report();
    expect(rep.summary.adjusted).toBeGreaterThan(0);
  });
});

describe('skin: reports through the protocol', () => {
  it('a HUMAN drummer\'s adjustments arrive as a report message with frames', async () => {
    const { harness } = await import('@wubl/device/conformance');
    const { withParams } = await import('@wubl/device/verify');
    const h = harness(withParams(definition, { performer: 2 }));
    h.render([{ t: 100, kind: 'on', note: 36 + V.CH, vel: 0.7 }, { t: 100, kind: 'on', note: 36 + V.SNARE, vel: 0.7 }, { t: 100, kind: 'on', note: 36 + V.TOM, vel: 0.7 }, { t: 100, kind: 'on', note: 36 + V.HTOM, vel: 0.7 }]);
    const rep = h.out.find((m) => m.type === 'report') as unknown as { entries: { kind: string; frame?: number }[] } | undefined;
    expect(rep).toBeTruthy();
    const adj = rep!.entries.filter((e) => e.kind === 'adjusted');
    expect(adj.length).toBeGreaterThan(0);
    for (const e of adj) expect(e.frame).toBe(100);
  });
});
