import { describe, expect, it } from 'vitest';
import {
  AcousticIdentity, BreathPerformer, Ensemble, PlayerModel, QUALITY_PARAM, RECORDING_PARAMS, ReportCollector, VARIATION_FX, performerMode, qualityDetail, qualityTier,
} from '../src/index.ts';
import { renderDevice, verifyInstrument } from '../src/verify.ts';
import { section, wind } from './fixtures/instruments.ts';

const SR = 48000;

describe('reports (§13.2)', () => {
  it('collects entries in the §13.2 shape, JSON-safe, bounded, with a summary', () => {
    const r = new ReportCollector('SKIN', 3);
    r.inferred('ghost note interpreted as left-hand rebound', { event: 1742, bar: 12, beat: 3.5 });
    r.adjusted('ride stroke moved to left hand during tom fill', 'ASSIST', { event: 1788, bar: 14, beat: 4 });
    r.infeasible('right hand cannot reach floor tom and ride within 40 ms', { event: 1801, bar: 15, beat: 1 }, 'play ride on beat 1.25 or use the left hand');
    r.limited('polyphony: oldest ringing note released', { note: 40, frame: Number.NaN });
    const rep = r.report({ clip: 'verse-drums' });
    expect(rep.module).toBe('SKIN'); expect(rep.clip).toBe('verse-drums');
    expect(rep.entries.map((e) => e.kind)).toEqual(['adjusted', 'infeasible', 'limited']); // inferred summarised by default
    expect(rep.summary).toEqual({ inferred: 1, adjusted: 1, infeasible: 1, limited: 1 });
    expect(rep.dropped).toBe(1); // capacity 3
    expect(rep.entries[1]).toEqual({ kind: 'infeasible', detail: 'right hand cannot reach floor tom and ride within 40 ms', event: 1801, bar: 15, beat: 1, suggestion: 'play ride on beat 1.25 or use the left hand' });
    expect(rep.entries[2]).toEqual({ kind: 'limited', detail: 'polyphony: oldest ringing note released', note: 40 });
    expect(JSON.parse(JSON.stringify(rep))).toEqual(rep);
    expect(r.report({ inferred: true }).entries.some((e) => e.kind === 'inferred')).toBe(false); // the oldest was dropped
    r.add({ kind: 'bogus' as never, detail: 'x' }); expect(r.size).toBe(3);
    r.clear(); expect(r.summary.adjusted).toBe(0);
  });
});

describe('PlayerModel', () => {
  const problem = { detail: 'right hand cannot reach floor tom and ride within 40 ms', adjustment: 'ride stroke moved to left hand', suggestion: 'use the left hand', note: 51 };
  it('FREE never adjusts: plays as written and reports infeasible', () => {
    const p = new PlayerModel('SKIN', 'FREE');
    expect(p.resolve(problem)).toBe(false);
    expect(p.resolve({ ...problem, severity: 'major' })).toBe(false);
    expect(p.report.summary).toEqual({ inferred: 0, adjusted: 0, infeasible: 2, limited: 0 });
  });
  it('ASSIST fixes minor problems only; HUMAN fixes both; every fix is reported adjusted with its mode', () => {
    const a = new PlayerModel('SKIN', 'ASSIST');
    expect(a.resolve(problem)).toBe(true);
    expect(a.resolve({ ...problem, severity: 'major' })).toBe(false);
    const h = new PlayerModel('SKIN', 'HUMAN');
    expect(h.resolve({ ...problem, severity: 'major' })).toBe(true);
    const e = h.report.report().entries[0]!;
    expect(e).toMatchObject({ kind: 'adjusted', mode: 'HUMAN', note: 51 });
    expect(e.detail).toContain('left hand');
    expect(performerMode(0)).toBe('FREE'); expect(performerMode(2)).toBe('HUMAN'); expect(performerMode(NaN)).toBe('FREE');
  });
});

describe('BreathPerformer', () => {
  const id = new AcousticIdentity(3, 'clarinet');
  it('a soft onset speaks slower than a loud one; pressure follows the dynamic', () => {
    const rise = (d: number) => { const b = new BreathPerformer(SR, id); b.start(d, 0.5); let n = 0; while (b.next() < 0.9 * d && n < SR) n++; return n; };
    expect(rise(0.2)).toBeGreaterThan(rise(0.9) * 2);
    const b = new BreathPerformer(SR, id); b.start(0.6, 0.5);
    let p = 0; for (let i = 0; i < SR / 2; i++) p = b.next();
    expect(p).toBeGreaterThan(0.5); expect(p).toBeLessThan(0.7);
  });

  it('long loud high notes cost more air; a rest refills it; the air stops without a click', () => {
    const use = (d: number, reg: number) => { const b = new BreathPerformer(SR, id); b.start(d, reg); for (let i = 0; i < SR; i++) b.next(); return 1 - b.reserve; };
    expect(use(0.9, 0.9)).toBeGreaterThan(use(0.3, 0.2) * 2);
    const b = new BreathPerformer(SR, id, { capacity: 4 });
    b.start(0.8, 0.5); for (let i = 0; i < SR * 2; i++) b.next();
    const low = b.reserve; b.stop();
    let prev = b.pressure; let jump = 0;
    for (let i = 0; i < SR * 2; i++) { const p = b.next(); jump = Math.max(jump, Math.abs(p - prev)); prev = p; }
    expect(jump).toBeLessThan(0.05);
    expect(b.reserve).toBeGreaterThan(low);
    expect(b.next()).toBe(0);
  });

  it('running out never stops a written note: it is played and reported infeasible, once', () => {
    const player = new PlayerModel('BREATH', 'FREE');
    const b = new BreathPerformer(SR, id, { capacity: 1 }, player);
    b.start(1, 1, { note: 62, frame: 1000 });
    let last = 0; for (let i = 0; i < SR * 3; i++) last = b.next();
    expect(b.reserve).toBe(0);
    expect(last).toBeGreaterThan(0.8);
    const entries = player.report.report().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'infeasible', note: 62, frame: 1000 });
  });

  it('effort shows as more wavering, not as a different note', () => {
    const waver = (capacity: number) => {
      const b = new BreathPerformer(SR, id, { capacity }); b.start(0.9, 0.9);
      const xs: number[] = []; for (let i = 0; i < SR * 3; i++) xs.push(b.next());
      const tail = xs.slice(SR * 2); const m = tail.reduce((a, c) => a + c, 0) / tail.length;
      return Math.sqrt(tail.reduce((a, c) => a + (c - m) ** 2, 0) / tail.length) / m;
    };
    expect(waver(2)).toBeGreaterThan(waver(40));
  });
});

describe('Ensemble', () => {
  const id = new AcousticIdentity(8, 'horn');
  it('players are related but distinct, fixed per identity', () => {
    const e = new Ensemble(SR, id, { players: 4 });
    const f = new Ensemble(SR, id, { players: 4 });
    expect(e.players.map((p) => p.tuning)).toEqual(f.players.map((p) => p.tuning));
    expect(new Set(e.players.map((p) => p.tuning.toFixed(6))).size).toBe(4);
    expect(e.players[0]!.pan).toBeLessThan(e.players[3]!.pan);
  });

  it('onsets: the earliest player is on the beat, the rest follow their tendencies, per event', () => {
    const e = new Ensemble(SR, id, { players: 4, timingMs: 15 });
    const a = new Float64Array(4); const b = new Float64Array(4); const c = new Float64Array(4);
    e.onsets(123, a); e.onsets(123, b); e.onsets(124, c);
    expect(Math.min(...a)).toBe(0);
    expect(Array.from(b)).toEqual(Array.from(a));
    expect(Array.from(c)).not.toEqual(Array.from(a));
    for (const v of a) expect(v).toBeLessThanOrEqual(61);
  });

  it('divides a chord by part order (horns: 1st and 3rd take the top), doubling when there are fewer notes', () => {
    const e = new Ensemble(SR, id, { players: 4, order: [0, 2, 1, 3] });
    const parts = new Int32Array(4);
    e.assign([60, 72, 64, 67], parts); // indices: 72 is 1, 67 is 3, 64 is 2, 60 is 0
    expect(Array.from(parts)).toEqual([1, 2, 3, 0]); // horn 1: 72, horn 3: 67, horn 2: 64, horn 4: 60
    e.assign([55, 67], parts);
    expect(Array.from(parts)).toEqual([1, 0, 1, 0]); // 1st and 3rd on 67, 2nd and 4th on 55
  });

  it('vibrato and drift move each player differently and stay in range', () => {
    const e = new Ensemble(SR, id, { players: 3, vibrato: { depth: 10 } });
    const tr = [[], [], []] as number[][];
    for (let i = 0; i < SR; i++) { e.next(); for (let k = 0; k < 3; k++) tr[k]!.push(e.cents(k)); }
    for (const t of tr) { expect(Math.max(...t.map(Math.abs))).toBeLessThan(40); expect(Math.max(...t) - Math.min(...t)).toBeGreaterThan(5); }
    expect(tr[0]!.slice(0, 1000)).not.toEqual(tr[1]!.slice(0, 1000));
  });
});

describe('QUALITY (§16.1)', () => {
  it('maps parameter values to tiers and picks detail', () => {
    expect(qualityTier(0)).toBe('SKETCH'); expect(qualityTier(1.4)).toBe('PLAY'); expect(qualityTier(9)).toBe('RENDER'); expect(qualityTier(NaN)).toBe('PLAY');
    expect(qualityDetail('SKETCH', { sketch: 4, play: 12, render: 32 })).toBe(4);
    expect(QUALITY_PARAM.options).toEqual(['SKETCH', 'PLAY', 'RENDER']);
    expect(RECORDING_PARAMS.map((p) => p.name)).toEqual(['DISTANCE', 'POSITION', 'WIDTH', 'AIR']);
    expect(VARIATION_FX.name).toBe('VAR');
  });

  it('changes detail, never decisions: the section plays the same onsets at SKETCH and RENDER', () => {
    const notes = [0, 0.4, 0.9].map((s, i) => ({ t: Math.round(s * SR) + i * 7, kind: 'on' as const, note: 60 + i * 4, vel: 0.7 }));
    const onsetFrames = (q: number) => {
      const r = renderDevice(section, notes, { seconds: 1.4, params: { quality: q } });
      // When does each note first sound? (The earliest player is always rendered on the note's own sample.)
      return notes.map((n) => { let i = n.t; while (i < r.L.length && r.L[i] === 0 && r.R[i] === 0) i++; return i; });
    };
    expect(onsetFrames(0)).toEqual(onsetFrames(2));
    const e = new Ensemble(SR, id8(), { players: 8, physical: { sketch: 3, play: 6, render: 8 } });
    expect([e.rendered('SKETCH'), e.rendered('PLAY'), e.rendered('RENDER')]).toEqual([3, 6, 8]);
  });

  it('…and the wind reports the same performance at every tier', () => {
    const phrase = [{ t: 100, kind: 'on' as const, note: 62, vel: 0.95 }, { t: SR * 9, kind: 'off' as const, note: 62 }];
    const reports = [0, 2].map((q) => { wind.reports.length = 0; renderDevice(wind, phrase, { seconds: 9.5, params: { quality: q } }); return wind.reports[0]!.report.report(); });
    expect(reports[0]!.entries.length).toBe(1);
    expect(reports[1]).toEqual(reports[0]);
  });
});

function id8(): AcousticIdentity { return new AcousticIdentity(8, 'violins'); }

describe('performers through the verification kit', () => {
  it('the wind (BreathPerformer, PlayerModel) passes every check', () => {
    expect(verifyInstrument(wind, { note: 60, carriesState: true, spacing: 3.5 }).checks.filter((c) => !c.ok)).toEqual([]);
  }, 60_000);
  it('the section (Ensemble, MicPair) passes every check', () => {
    expect(verifyInstrument(section, { note: 52 }).checks.filter((c) => !c.ok)).toEqual([]);
  }, 60_000);
});
