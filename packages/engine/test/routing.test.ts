import { describe, expect, it } from 'vitest';
import {
  BusRouter, MASTER_CHAIN, RETURN_A, RETURN_B, RINGS, busesLive, chainEffects, checkProject, dbToGain, editModule, emptyProject,
  findModule, mixInto, normalizeProject, projectGains, routingGains, sendOf, withChainEffects, withSend, type Project,
} from '../src/index.ts';

const fx = (id: string, bypass?: boolean) => ({ id, kind: 'fx-reverb', params: {}, ...(bypass ? { bypass } : {}) });
const block = (v: number, frames = 4) => new Float32Array(frames * 2).fill(v);

describe('routing gains', () => {
  const strip = { volume: 0, pan: 0, mute: false, solo: false };

  it('lays rings out as tracks, returns, then the master chain at unity', () => {
    const g = routingGains([strip, strip], [{ ...strip, volume: -6 }, strip]);
    expect(g.rings.length).toBe((2 + 2 + 1) * 2);
    expect(g.rings[4]).toBeCloseTo(dbToGain(-6));
    expect([g.rings[8], g.rings[9]]).toEqual([1, 1]);
  });

  it('sends post-fader by default and pre-fader on request', () => {
    const g = routingGains([{ ...strip, volume: -6, sends: [{ db: -3 }, { db: -3, pre: true }] }], [strip, strip]);
    expect(g.sends[0]).toBeCloseTo(dbToGain(-3) * dbToGain(-6));
    expect(g.sends[1]).toBeCloseTo(dbToGain(-3));
  });

  it('silences sends with mute and with another track solo, and keeps returns solo-safe', () => {
    const g = routingGains([
      { ...strip, mute: true, sends: [{ db: 0, pre: true }] },
      { ...strip, sends: [{ db: 0 }] },
      { ...strip, solo: true, sends: [{ db: 0 }] },
    ], [strip, strip]);
    expect(g.sends[0]).toBe(0);
    expect(g.sends[2]).toBe(0);
    expect(g.sends[4]).toBe(1);
    expect(g.rings[2]).toBe(0);
    expect(g.rings[3 * 2]).toBe(1); // return A still plays under a track solo
  });

  it('solos a return: only soloed returns sound, every track still feeds them', () => {
    const g = routingGains([{ ...strip, sends: [{ db: 0 }] }], [{ ...strip, solo: true }, strip]);
    expect(g.rings[0]).toBe(0);
    expect(g.sends[0]).toBe(1);
    expect(g.rings[2]).toBe(1);
    expect(g.rings[4]).toBe(0);
  });

  it('treats a bypassed instrument as mute for its sends', () => {
    const p = emptyProject();
    const q: Project = { ...p, tracks: p.tracks.map((t, i) => (i === 0 ? withSend({ ...t, instrument: { id: 'i', kind: 'poly', params: {}, bypass: true } }, 0, { db: 0 }) : t)) };
    expect(projectGains(q).sends[0]).toBe(0);
  });
});

describe('project chains', () => {
  it('numbers chains as tracks, then return A, return B, master', () => {
    expect([RETURN_A, RETURN_B, MASTER_CHAIN, RINGS]).toEqual([8, 9, 10, 11]);
    let p = emptyProject();
    p = withChainEffects(p, RETURN_B, [fx('rv')]);
    p = withChainEffects(p, MASTER_CHAIN, [fx('sq')]);
    expect(chainEffects(p, RETURN_B)!.map((e) => e.id)).toEqual(['rv']);
    expect(findModule(p, 'sq')).toMatchObject({ chain: MASTER_CHAIN, slot: 1 });
    const q = editModule(p, 'rv', (d) => ({ ...d, bypass: true }));
    expect(q.returns![1]!.effects[0]!.bypass).toBe(true);
    expect(q.tracks.every((t, i) => t === p.tracks[i])).toBe(true);
  });

  it('turns a send on and off and keeps the other one', () => {
    const t = emptyProject().tracks[0]!;
    const a = withSend(t, 1, { db: -9, pre: true });
    expect(a.sends).toEqual([null, { db: -9, pre: true }]);
    expect(sendOf(a, 1)).toEqual({ db: -9, pre: true });
    expect(withSend(a, 1, { db: -70 }).sends).toBeUndefined();
  });

  it('runs a return while it has sends or an effect, and the master chain only with an active effect', () => {
    const p = emptyProject();
    expect(busesLive(p)).toEqual({ returns: [false, false], master: false });
    const q = withChainEffects({ ...p, tracks: p.tracks.map((t, i) => (i === 2 ? withSend(t, 0, { db: -6 }) : t)) }, RETURN_B, [fx('rv')]);
    expect(busesLive(q).returns).toEqual([true, true]);
    expect(busesLive(withChainEffects(p, MASTER_CHAIN, [fx('sq', true)])).master).toBe(false);
    expect(busesLive(withChainEffects(p, MASTER_CHAIN, [fx('sq')])).master).toBe(true);
  });

  it('loads older files with two empty returns and round-trips routing through JSON', () => {
    const old = JSON.parse(JSON.stringify(emptyProject()));
    delete old.returns;
    delete old.masterEffects;
    const n = normalizeProject(checkProject(old) as Project);
    expect(n.returns!.map((b) => b.name)).toEqual(['A', 'B']);
    expect(n.masterEffects).toEqual([]);
    let p = withChainEffects(emptyProject(), MASTER_CHAIN, [fx('sq')]);
    p = { ...p, returns: p.returns!.map((b, r) => (r === 0 ? { ...b, volume: -Infinity } : b)), tracks: p.tracks.map((t, i) => (i === 0 ? withSend(t, 0, { db: -12 }) : t)) };
    const back = normalizeProject(checkProject(JSON.parse(JSON.stringify(p))) as Project);
    expect(back.returns![0]!.volume).toBe(-70);
    expect(back.tracks[0]!.sends).toEqual([{ db: -12 }, null]);
    expect(back.masterEffects!.map((e) => e.id)).toEqual(['sq']);
  });

  it('refuses malformed routing', () => {
    const p = JSON.parse(JSON.stringify(emptyProject()));
    expect(checkProject({ ...p, masterEffects: [fx('a'), fx('b'), fx('c')] })).toBe('bad master chain');
    expect(checkProject({ ...p, returns: [{ effects: [{ id: 1 }] }] })).toBe('bad bus device');
    expect(checkProject({ ...p, tracks: p.tracks.map((t: object) => ({ ...t, sends: 'x' })) })).toBe('bad sends');
  });
});

describe('BusRouter', () => {
  const strip = { volume: 0, pan: 0, mute: false, solo: false };

  function router() {
    const rets: [number, number, Float32Array][] = [];
    const masters: [number, Float32Array][] = [];
    const r = new BusRouter({ ret: (k, t0, pcm) => rets.push([k, t0, pcm]), master: (t0, pcm) => masters.push([t0, pcm]) });
    return { r, rets, masters };
  }

  it('opens nothing when no bus is live', () => {
    const { r } = router();
    r.open(0, 4, [0, 1], routingGains([strip, strip], [strip, strip]), { returns: [false, false], master: false });
    expect(r.size).toBe(0);
    expect(r.wants(0, 0)).toBe(false);
  });

  it('sums the sends into a return once every track is in, in track order', () => {
    const { r, rets } = router();
    const g = routingGains([{ ...strip, sends: [{ db: -6 }] }, { ...strip, sends: [{ db: 0 }] }], [strip, strip]);
    r.open(512, 4, [0, 1], g, { returns: [true, false], master: false });
    r.track(1, 512, block(0.5));
    expect(rets.length).toBe(0);
    r.track(0, 512, block(0.25));
    expect(rets.length).toBe(1);
    const want = new Float32Array(8);
    mixInto(want, 0, block(0.25), 0, 4, g.sends[0]!, g.sends[0]!);
    mixInto(want, 0, block(0.5), 0, 4, g.sends[2]!, g.sends[2]!);
    expect(rets[0]![2]).toEqual(want);
    expect(r.size).toBe(0);
  });

  it('runs a live return with no sending tracks on silence (for tails)', () => {
    const { r, rets } = router();
    r.open(0, 4, [], routingGains([strip], [strip, strip]), { returns: [false, true], master: false });
    expect(rets.map(([k]) => k)).toEqual([1]);
    expect(rets[0]![2].every((v) => v === 0)).toBe(true);
  });

  it('waits for every return, even one that answers at once, before the master sum', () => {
    const masters: [number, Float32Array][] = [];
    // Return A has no effects: the shell hands its input straight back.
    const r: BusRouter = new BusRouter({ ret: (k, t0, pcm) => { if (k === 0) r.ret(0, t0, pcm); }, master: (t0, pcm) => masters.push([t0, pcm]) });
    const g = routingGains([{ ...strip, sends: [{ db: 0 }, { db: 0 }] }], [strip, { ...strip, volume: -6 }]);
    r.open(0, 4, [0], g, { returns: [true, true], master: true });
    r.track(0, 0, block(0.1));
    expect(masters.length).toBe(0);
    r.ret(1, 0, block(0.2));
    expect(masters.length).toBe(1);
    const want = new Float32Array(8);
    mixInto(want, 0, block(0.1), 0, 4, g.rings[0]!, g.rings[1]!);
    mixInto(want, 0, block(0.1), 0, 4, g.rings[2]!, g.rings[3]!);
    mixInto(want, 0, block(0.2), 0, 4, g.rings[4]!, g.rings[5]!);
    expect(masters[0]![1]).toEqual(want);
  });

  it('goes on with silence for a failed track and forgets late blocks', () => {
    const { r, rets } = router();
    const live = { returns: [true, false], master: false };
    const g = routingGains([{ ...strip, sends: [{ db: 0 }] }, strip], [strip, strip]);
    r.open(0, 4, [0, 1], g, live);
    r.open(512, 4, [0, 1], g, live);
    r.track(1, 0, block(1));
    r.failTrack(0);
    expect(rets.map(([, t0]) => t0)).toEqual([0]);
    r.dropBefore(1024);
    expect(r.size).toBe(0);
  });
});
