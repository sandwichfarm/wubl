import { describe, expect, it } from 'vitest';
import { emptyProject, MASTER_CHAIN, newTrack, RETURN_A, RETURN_B, returnsOf, withSend, withStrip, type Project, type StripPatch } from '@wubl/engine';
import { bindProject, ToolError } from '../src/agent/args.ts';
import { bindReturns, busesOut, chain0, chainLabel, moduleIn, parseSends, sendsOut, setStrip } from '../src/agent/routing.ts';

const base = (): Project => {
  const p = emptyProject('t');
  return {
    ...p,
    tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, name: 'KIT', instrument: { id: 'd1', kind: 'drums', params: {} } } : t)),
    returns: returnsOf(p).map((b, r) => (r === 0 ? { ...b, effects: [{ id: 'rv', kind: 'fx-reverb', params: {} }] } : b)),
    masterEffects: [{ id: 'm1', kind: 'fx-tape', params: {} }],
  };
};

/** The store's routing setters, over a plain project. */
function standIn(p = base()) {
  const s = {
    project: p,
    renameTrack(i: number, name: string) { s.project = { ...s.project, tracks: s.project.tracks.map((t, j) => (j === i ? { ...t, name } : t)) }; },
    setMix(i: number, m: { volume?: number; pan?: number; mute?: boolean; solo?: boolean }) {
      s.project = { ...s.project, tracks: s.project.tracks.map((t, j) => (j === i ? { ...t, ...(m.volume !== undefined ? { volume: m.volume } : {}), ...(m.pan !== undefined ? { pan: m.pan } : {}), ...(m.mute !== undefined ? { mute: m.mute } : {}), ...(m.solo !== undefined ? { solo: m.solo } : {}) } : t)) };
    },
    setSend(i: number, r: number, m: { db?: number; pre?: boolean }) {
      s.project = { ...s.project, tracks: s.project.tracks.map((t, j) => {
        if (j !== i) return t;
        const now = t.sends?.[r] ?? null;
        const db = m.db ?? (m.pre !== undefined && !now ? -12 : now?.db ?? -70);
        return withSend(t, r, db <= -70 ? null : { db, pre: m.pre ?? now?.pre ?? false });
      }) };
    },
    setStrip(chain: number, m: StripPatch) { s.project = withStrip(s.project, chain, m); },
    chainLatency: (_chain: number) => 0,
    setReturn(r: number, m: { volume?: number; pan?: number; mute?: boolean; solo?: boolean }) {
      s.project = { ...s.project, returns: returnsOf(s.project).map((b, k) => (k === r ? { ...b, ...(m.volume !== undefined ? { volume: m.volume } : {}), ...(m.pan !== undefined ? { pan: m.pan } : {}), ...(m.mute !== undefined ? { mute: m.mute } : {}), ...(m.solo !== undefined ? { solo: m.solo } : {}) } : b)) };
    },
  };
  return s;
}
const run = (s: ReturnType<typeof standIn>, a: Record<string, unknown>) => setStrip(s as never, a);

describe('agent routing arguments', () => {
  it('tracks, returns and the master chain', () => {
    bindProject(() => emptyProject());
    bindReturns(() => 2);
    expect([chain0(1), chain0(8), chain0('A'), chain0('b'), chain0('master'), chain0('3')]).toEqual([0, 7, RETURN_A, RETURN_B, MASTER_CHAIN, 2]);
    expect(() => chain0(9)).toThrow(ToolError);
    expect(() => chain0('C')).toThrow(/no return C/);
    expect(() => chain0('master', 'track', false)).toThrow(/"A", "B"$/);
    // More tracks and returns: the arguments follow the project.
    bindProject(() => ({ ...emptyProject(), tracks: Array.from({ length: 12 }, (_, i) => newTrack(i)) }));
    bindReturns(() => 3);
    expect([chain0(12), chain0('C')]).toEqual([11, RETURN_A + 2]);
    expect(() => chain0(13)).toThrow(ToolError);
    bindProject(null);
    bindReturns(() => 2);
    expect([0, RETURN_A, RETURN_B, MASTER_CHAIN].map(chainLabel)).toEqual([1, 'A', 'B', 'master']);
  });

  it('sends: levels, pre, null and junk', () => {
    expect(parseSends({ A: { db: -12 }, B: null })).toEqual([{ r: 0, db: -12 }, { r: 1, db: -70 }]);
    expect(parseSends({ b: { db: null, pre: true } })).toEqual([{ r: 1, db: -70, pre: true }]);
    expect(parseSends({ A: { db: -100 } })).toEqual([{ r: 0, db: -70 }]);
    expect(() => parseSends({ C: {} })).toThrow(/no return "C"/);
    expect(() => parseSends({ A: { level: 3 } })).toThrow(/takes db and pre/);
    expect(() => parseSends({ A: { db: 12 } })).toThrow(ToolError);
    expect(() => parseSends([])).toThrow(ToolError);
  });

  it('bus modules: effects only, found by chain slot', () => {
    const p = base();
    expect(moduleIn(p, RETURN_A, 1).id).toBe('rv');
    expect(moduleIn(p, MASTER_CHAIN, 1).id).toBe('m1');
    expect(moduleIn(p, 0, 0).id).toBe('d1');
    expect(() => moduleIn(p, RETURN_A, 0)).toThrow(/return A takes effects only/);
    expect(() => moduleIn(p, RETURN_B, 1)).toThrow(/return B has no module in chain slot 1/);
    expect(() => moduleIn(p, MASTER_CHAIN, 2)).toThrow(/the master chain has no module/);
  });
});

describe('set_track with sends and returns', () => {
  it('sets a track\'s sends next to its strip', () => {
    const s = standIn();
    const out = run(s, { track: 1, volume_db: -3, sends: { A: { db: -9 }, B: { pre: true } } });
    expect(out).toMatchObject({ ok: true, track: 1, volume_db: -3, sends: { A: { db: -9, pre: false }, B: { db: -12, pre: true } } });
    expect(sendsOut(s.project.tracks[0]!)).toEqual({ A: { db: -9, pre: false }, B: { db: -12, pre: true } });
    run(s, { track: 1, sends: { A: null, B: { db: null } } });
    expect(sendsOut(s.project.tracks[0]!)).toEqual({ A: null, B: null });
    expect(s.project.tracks[0]!.sends).toBeUndefined();
  });

  it('sets a return\'s strip and refuses what a return lacks', () => {
    const s = standIn();
    expect(run(s, { track: 'B', volume_db: -6, pan: 0.5, mute: true, solo: false })).toEqual({ ok: true, track: 'B', name: 'RETURN B', volume_db: -6, pan: 0.5, mute: true, solo: false });
    expect(returnsOf(s.project)[1]).toMatchObject({ volume: -6, pan: 0.5, mute: true });
    expect(() => run(s, { track: 'A', name: 'VERB' })).toThrow(/volume_db, pan, mute, solo, hpf_hz, lpf_hz and width only \(not name\)/);
    expect(() => run(s, { track: 'A', sends: { B: { db: 0 } } })).toThrow(/not sends/);
    expect(() => run(s, { track: 'master', volume_db: 0 })).toThrow(ToolError);
  });

  it('reads the returns and the master chain', () => {
    const s = standIn();
    run(s, { track: 1, sends: { A: { db: -6, pre: true } } });
    const b = busesOut(s.project, (e, chain) => ({ chain, module: e.kind }));
    expect(b.returns[0]).toMatchObject({ track: 'A', name: 'RETURN A', volume_db: 0, effects: [{ chain: 1, module: 'fx-reverb' }], fed_by: [{ track: 1, db: -6, pre: true }] });
    expect(b.returns[1]).toMatchObject({ track: 'B', effects: [], fed_by: [] });
    expect(b.master).toEqual({ track: 'master', volume_db: 0, effects: [{ chain: 1, module: 'fx-tape' }] });
  });
});
