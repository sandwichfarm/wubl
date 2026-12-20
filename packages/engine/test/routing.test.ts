import { describe, expect, it } from 'vitest';
import {
  MixGraph, MASTER_CHAIN, MAX_RETURNS, MAX_TRACKS, SCENES, RETURN_A, RETURN_B, RINGS, busesLive, chainEffects, checkProject, dbToGain, editModule, emptyClip, emptyProject, newRegion,
  findModule, mixInto, mixPlan, mixRamp, newTrack, normalizeProject, outputChoices, outputOf, projectGains, routingGains, sendOf,
  returnsOf, withChainEffects, withSend, mixDevice, type Project,
} from '../src/index.ts';

const fx = (id: string, bypass?: boolean) => ({ id, kind: 'fx-reverb', params: {}, ...(bypass ? { bypass } : {}) });
const block = (v: number, frames = 4) => new Float32Array(frames * 2).fill(v);

it('shares the read-only return list and still bounds oversized or legacy projects', () => {
  const p = emptyProject();
  expect(p.returns?.length).toBeGreaterThan(0);
  expect(returnsOf(p)).toBe(p.returns);
  const extra = Array.from({ length:MAX_RETURNS + 1 }, () => p.returns![0]!);
  expect(returnsOf({ ...p, returns:extra })).toHaveLength(MAX_RETURNS);
  expect(extra).toHaveLength(MAX_RETURNS + 1);
  expect(returnsOf({ ...p, returns:[] })).toHaveLength(p.returns!.length);
  expect(returnsOf({ ...p, returns:undefined })).toHaveLength(p.returns!.length);
});

describe('routing gains', () => {
  const strip = { volume: 0, pan: 0, mute: false, solo: false };

  it('lays rings out as tracks, returns, then the master chain at unity', () => {
    const g = routingGains([strip, strip], [{ ...strip, volume: -6 }, strip]);
    expect(g.rings.length).toBe(RINGS * 2);
    expect(g.rings[RETURN_A * 2]).toBeCloseTo(dbToGain(-6));
    expect([g.rings[MASTER_CHAIN * 2], g.rings[MASTER_CHAIN * 2 + 1]]).toEqual([1, 1]);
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
    expect(g.sends[8]).toBe(0);
    expect(g.sends[16]).toBe(1);
    expect(g.rings[2]).toBe(0);
    expect(g.rings[RETURN_A * 2]).toBe(1); // return A still plays under a track solo
  });

  it('solos a return: only soloed returns sound, every track still feeds them', () => {
    const g = routingGains([{ ...strip, sends: [{ db: 0 }] }], [{ ...strip, solo: true }, strip]);
    expect(g.rings[0]).toBe(0);
    expect(g.sends[0]).toBe(1);
    expect(g.rings[RETURN_A * 2]).toBe(1);
    expect(g.rings[RETURN_B * 2]).toBe(0);
  });

  it('solos through groups: a soloed group opens its tracks, a soloed track opens its groups', () => {
    // 0 is a group; 1 and 2 go into it; 3 goes to the master.
    const tracks = [{ ...strip }, { ...strip, parent: 0 }, { ...strip, parent: 0 }, { ...strip }];
    const g1 = routingGains([{ ...strip, solo: true }, ...tracks.slice(1)], [strip]);
    expect([g1.rings[0], g1.rings[2], g1.rings[4], g1.rings[6]]).toEqual([1, 1, 1, 0]);
    const g2 = routingGains([tracks[0]!, { ...strip, parent: 0, solo: true }, tracks[2]!, tracks[3]!], [strip]);
    expect([g2.rings[0], g2.rings[2], g2.rings[4], g2.rings[6]]).toEqual([1, 1, 0, 0]);
  });

  it('ramps gains across a block, and equal ends are mixInto', () => {
    const a = new Float32Array(8); const b = new Float32Array(8);
    mixRamp(a, 0, block(1), 0, 4, 0.5, 0.5, 0.5, 0.5); mixInto(b, 0, block(1), 0, 4, 0.5, 0.5);
    expect(a).toEqual(b);
    const r = new Float32Array(8);
    mixRamp(r, 0, block(1), 0, 4, 0, 0, 1, 1);
    expect([r[0], r[2], r[4], r[6]]).toEqual([0, 0.25, 0.5, 0.75]);
  });

  it('treats a bypassed instrument as mute for its sends', () => {
    const p = emptyProject();
    const q: Project = { ...p, tracks: p.tracks.map((t, i) => (i === 0 ? withSend({ ...t, instrument: { id: 'i', kind: 'poly', params: {}, bypass: true } }, 0, { db: 0 }) : t)) };
    expect(projectGains(q).sends[0]).toBe(0);
  });
});

describe('project chains', () => {
  it('numbers chains as tracks, then return A, return B, master', () => {
    expect([MAX_TRACKS, RETURN_A, RETURN_B, MASTER_CHAIN, RINGS]).toEqual([64, 64, 65, 72, 73]);
    let p = emptyProject();
    p = withChainEffects(p, RETURN_B, [fx('rv')]);
    p = withChainEffects(p, MASTER_CHAIN, [fx('sq')]);
    expect(chainEffects(p, RETURN_B)!.map((e) => e.id)).toEqual(['rv']);
    expect(findModule(p, 'sq')).toMatchObject({ chain: MASTER_CHAIN, slot: 1 });
    const q = editModule(p, 'rv', (d) => ({ ...d, bypass: true }));
    expect(q.returns![1]!.effects[0]!.bypass).toBe(true);
    expect(q.tracks.every((t, i) => t === p.tracks[i])).toBe(true);
  });

  it('pads legacy eight-scene projects while preserving existing scene and region references', () => {
    const p = emptyProject();
    const clip = emptyClip('OLD OUTRO');
    const old = {
      ...p,
      scenes: p.scenes.slice(0, 8),
      tracks: p.tracks.map((t, i) => ({ ...t, slots: t.slots.slice(0, 8).map((_, j) => i === 0 && j === 7 ? clip : null) })),
      arrangement: { lanes: [[newRegion(7, 0, clip.lengthTicks)]], markers: [], loop: { startTick: 0, endTick: clip.lengthTicks, on: false } },
    };
    const validated = checkProject(JSON.parse(JSON.stringify(old)));
    if (typeof validated === 'string') throw new Error(validated);
    const migrated = normalizeProject(validated);
    expect(migrated.scenes).toHaveLength(SCENES);
    expect(migrated.scenes.slice(0, 8)).toEqual(old.scenes);
    expect(migrated.tracks[0]!.slots[7]).toEqual(clip);
    expect(migrated.tracks[0]!.slots.slice(8)).toEqual(Array(8).fill(null));
    expect(migrated.arrangement!.lanes[0]).toEqual(old.arrangement.lanes[0]);
    expect(checkProject(migrated)).not.toBeTypeOf('string');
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
    expect(checkProject({ ...p, masterEffects: Array.from({ length: 9 }, (_, i) => fx(`m${i}`)) })).toBe('bad master chain');
    expect(checkProject({ ...p, masterEffects: Array.from({ length: 8 }, (_, i) => fx(`m${i}`)) })).not.toBeTypeOf('string');
    expect(checkProject({ ...p, tracks: Array(MAX_TRACKS + 1).fill(p.tracks[0]) })).toBe('bad tracks');
    expect(checkProject({ ...p, returns: Array(9).fill(p.returns[0]) })).toBe('bad returns');
    expect(checkProject({ ...p, returns: [{ effects: [{ id: 1 }] }] })).toBe('bad bus device');
    expect(checkProject({ ...p, tracks: p.tracks.map((t: object) => ({ ...t, sends: 'x' })) })).toBe('bad sends');
  });
});

describe('groups and output routing', () => {
  /** Tracks: 0 KICK, 1 SNARE, 2 DRUMS (group), 3 BASS; kick and snare go into DRUMS. */
  function grouped(): Project {
    const p = emptyProject();
    const g = newTrack(2, { group: true, name: 'DRUMS' });
    const tracks = p.tracks.slice(0, 4).map((t, i) => (i === 2 ? g : i < 2 ? { ...t, output: g.id, instrument: { id: `i${i}`, kind: 'poly', params: {} } } : { ...t, instrument: { id: `i${i}`, kind: 'poly', params: {} } }));
    return normalizeProject({ ...p, tracks, arrangement: { lanes: [[], [], [], []], loop: { startTick: 0, endTick: 3840, on: false }, markers: [] } });
  }

  it('routes into a group, refuses loops, and lists the groups a track may join', () => {
    const p = grouped();
    expect([0, 1, 2, 3].map((i) => outputOf(p, i))).toEqual([2, 2, MASTER_CHAIN, MASTER_CHAIN]);
    expect(outputChoices(p, 3).map((c) => c.name)).toEqual(['DRUMS']);
    expect(outputChoices(p, 2)).toEqual([]);
    // A loop in a hand-edited file goes to the master when loaded.
    const g2 = newTrack(4, { group: true, name: 'BUS' });
    const loop = { ...p, tracks: [...p.tracks.map((t, i) => (i === 2 ? { ...t, output: g2.id } : t)), { ...g2, output: p.tracks[2]!.id }] };
    const n = normalizeProject(checkProject(JSON.parse(JSON.stringify(loop))) as Project);
    expect(n.tracks.filter((t) => t.group && t.output).length).toBeLessThan(2);
  });

  it('plans which rings the mixer sums: grouped tracks are only metered', () => {
    const plan = mixPlan(grouped());
    expect([...plan.direct.slice(0, 4)]).toEqual([0, 0, 1, 1]);
    expect(plan.groups).toEqual([2]);
    expect(plan.busy).toBe(true);
    expect(plan.masterRing).toBe(false);
    const empty = mixPlan(emptyProject());
    expect(empty.busy).toBe(false);
    expect([...empty.direct.slice(0, 8)].every((d) => d === 1)).toBe(true);
  });

  it('a strip with automated volume is summed in the shell, into the master ring', () => {
    const p = grouped();
    const q = { ...p, arrangement: { ...p.arrangement!, automation: [{ device: mixDevice(p.tracks[3]!.id), param: 'volume', points: [{ tick: 0, value: -12 }] }] } };
    const plan = mixPlan(q);
    expect(plan.direct[3]).toBe(0);
    expect(plan.masterRing).toBe(true);
    const g = projectGains(q, new Map([[`${mixDevice(p.tracks[3]!.id)}\u0000volume`, -12]]));
    expect(g.rings[6]).toBeCloseTo(dbToGain(-12));
  });

  it('retains a source awaiting its siblings after a mixer transfer detaches the original', () => {
    const p = withChainEffects(grouped(), MASTER_CHAIN, [fx('sq')]);
    const g = projectGains(p);
    const started: Float32Array[] = [];
    const graph = new MixGraph({ start: (c, t0, pcm) => {
      started.push(pcm.slice());
      graph.done(c, t0, pcm, true);
      structuredClone(pcm, { transfer: [pcm.buffer] });
    } });
    graph.open(0, 4, [0, 1, 3], mixPlan(p), g);
    for (const i of [1, 0, 3]) {
      const source = block(0.5);
      graph.done(i, 0, source, true);
      structuredClone(source, { transfer: [source.buffer] });
    }
    const group = new Float32Array(8);
    for (const i of [0, 1]) mixInto(group, 0, block(0.5), 0, 4, g.rings[2*i]!, g.rings[2*i+1]!);
    const master = new Float32Array(8);
    mixInto(master, 0, group, 0, 4, g.rings[4]!, g.rings[5]!);
    mixInto(master, 0, block(0.5), 0, 4, g.rings[6]!, g.rings[7]!);
    expect(started).toEqual([group, master]);
    expect(graph.size).toBe(0);
  });

  it('sums children into their group through their faders, then the group to the master ring when the master chain is live', () => {
    const p = withChainEffects(grouped(), MASTER_CHAIN, [fx('sq')]);
    const plan = mixPlan(p);
    const g = projectGains(p);
    const started: [number, Float32Array][] = [];
    const graph: MixGraph = new MixGraph({ start: (c, t0, pcm) => { started.push([c, pcm]); graph.done(c, t0, pcm); } });
    graph.open(0, 4, [0, 1, 3], plan, g);
    graph.done(1, 0, block(0.5));
    expect(started.length).toBe(0);
    graph.done(0, 0, block(0.25));
    expect(started.map(([c]) => c)).toEqual([2]);
    const want = new Float32Array(8);
    mixInto(want, 0, block(0.25), 0, 4, g.rings[0]!, g.rings[1]!);
    mixInto(want, 0, block(0.5), 0, 4, g.rings[2]!, g.rings[3]!);
    expect(started[0]![1]).toEqual(want);
    graph.done(3, 0, block(0.1));
    expect(started.map(([c]) => c)).toEqual([2, MASTER_CHAIN]);
    const master = new Float32Array(8);
    mixInto(master, 0, want, 0, 4, g.rings[4]!, g.rings[5]!);
    mixInto(master, 0, block(0.1), 0, 4, g.rings[6]!, g.rings[7]!);
    expect(started[1]![1]).toEqual(master);
    expect(graph.size).toBe(0);
  });

  it('feeds returns from tracks and groups, waits for every return before the master, and goes on after a failure', () => {
    let p = grouped();
    p = { ...p, tracks: p.tracks.map((t, i) => (i === 2 || i === 3 ? withSend(t, 0, { db: 0 }) : t)) };
    p = withChainEffects(p, MASTER_CHAIN, [fx('sq')]);
    const plan = mixPlan(p);
    const g = projectGains(p);
    const order: number[] = [];
    const graph: MixGraph = new MixGraph({ start: (c, t0, pcm) => { order.push(c); graph.done(c, t0, pcm); } });
    graph.open(0, 4, [0, 1, 3], plan, g);
    graph.done(3, 0, block(0.1));
    graph.done(0, 0, block(0.1));
    graph.failTrack(1);
    expect(order).toEqual([2, RETURN_A, MASTER_CHAIN]);
    graph.open(512, 4, [0, 1, 3], plan, g);
    graph.dropBefore(1024);
    expect(graph.size).toBe(0);
  });

  it('goes on when a bus with nothing to wait for answers at once (a stopped chain) and that completes the master', () => {
    // Issue #75: a bus whose chain has no running stage hands its output back inside `start`. When that was the
    // master ring's last input, the master fired (and was forgotten) before `open` reached it, and `open` threw.
    let p = withChainEffects(grouped(), RETURN_A, [fx('verb')]);
    p = withChainEffects(p, MASTER_CHAIN, [fx('lim')]);
    const plan = mixPlan(p);
    const g = projectGains(p);
    const order: number[] = [];
    const graph: MixGraph = new MixGraph({ start: (c, t0, pcm) => { order.push(c); graph.done(c, t0, pcm); } });
    // No track renders this block (every instrument stopped, or a freeze rendering only frozen audio).
    expect(() => graph.open(0, 4, [], plan, g)).not.toThrow();
    expect(order).toEqual([2, RETURN_A, MASTER_CHAIN]);
    expect(graph.size).toBe(0);
    // With a track still to come, the master waits for it and fires once.
    order.length = 0;
    expect(() => graph.open(512, 4, [3], plan, g)).not.toThrow();
    expect(order).toEqual([2, RETURN_A]);
    graph.done(3, 512, block(0.1));
    expect(order).toEqual([2, RETURN_A, MASTER_CHAIN]);
    expect(graph.size).toBe(0);
  });

  it('goes on when an empty group answering at once completes its parent group', () => {
    const base = grouped();
    const outer = newTrack(4, { group: true, name: 'ALL' });
    const tracks = [...base.tracks.slice(0, 4).map((t, i) => (i === 2 ? { ...t, output: outer.id } : t)), outer];
    const p = withChainEffects(normalizeProject({ ...base, tracks, arrangement: { ...base.arrangement!, lanes: [[], [], [], [], []] } }), MASTER_CHAIN, [fx('lim')]);
    const plan = mixPlan(p);
    expect(plan.groups).toEqual([2, 4]);
    const order: number[] = [];
    const graph: MixGraph = new MixGraph({ start: (c, t0, pcm) => { order.push(c); graph.done(c, t0, pcm); } });
    expect(() => graph.open(0, 4, [3], plan, projectGains(p))).not.toThrow();
    expect(order).toEqual([2, 4]);
    graph.done(3, 0, block(0.1));
    expect(order).toEqual([2, 4, MASTER_CHAIN]);
    expect(graph.size).toBe(0);
  });

  it('opens nothing when every strip is summed by the mixer', () => {
    const graph = new MixGraph({ start: () => {} });
    const p = emptyProject();
    graph.open(0, 4, [0, 1], mixPlan(p), projectGains(p));
    expect(graph.size).toBe(0);
  });
});
