import { describe, expect, it } from 'vitest';
import { BUS_FX, TRACK_FX, checkProject, emptyProject, normalizeProject, type Project } from '../src/project.ts';
import { RINGS, RING_RETURNS } from '../src/mix.ts';
import {
  MASTER_CHAIN, MixGraph, NO_LATENCY, RETURN_A, RETURN_B, allChains, chainCapacity,
  chainEffects, chainExists, chainInstrument, chainName, childrenOf, depthOf, editModule,
  findModule, isBus, masterGain, mixAutoKey, mixDirect, mixLatency, mixPlan, outputOf,
  projectGains, withChainEffects, withSlotShape, withStrip,
} from '../src/routing.ts';
import { LiveFifo, SidechainRouter } from '../src/sidechain.ts';

const instrument = { id: 'voice', kind: 'poly', params: {} };
const effect = { id: 'reverb', kind: 'fx-reverb', params: {} };

describe('ring layout at the project boundary', () => {
  it('distinguishes vacant capacity, frozen sources and legacy projects without buses', () => {
    const base = emptyProject();
    const p: Project = {
      ...base, returns: undefined, masterEffects: undefined, masterVolume: undefined,
      tracks: [{ ...base.tracks[0]!, instrument, frozen: { sample: 'clip', frames: 512 } }],
    };
    expect([0, 1, RETURN_A, RETURN_B + 1, MASTER_CHAIN, RINGS].map(i => chainExists(p, i))).toEqual([true, false, true, false, true, false]);
    expect(chainInstrument(p, 0)).toBe(instrument);
    expect(chainInstrument(p, 1)).toBeNull();
    expect(chainInstrument(p, RETURN_A)).toBeNull();
    expect(chainEffects(p, 0)).toBe(p.tracks[0]!.effects);
    expect(chainEffects(p, MASTER_CHAIN)).toEqual([]);
    expect(chainEffects(p, RINGS)).toBeUndefined();
    expect([0, 1, RETURN_A, RETURN_B + 1, MASTER_CHAIN].map(i => chainName(p, i))).toEqual([p.tracks[0]!.name, '2', 'RETURN A', 'RETURN C', 'MASTER']);
    expect([0, RETURN_A, MASTER_CHAIN, RINGS].map(isBus)).toEqual([false, true, true, false]);
    expect([0, MASTER_CHAIN].map(chainCapacity)).toEqual([TRACK_FX, BUS_FX]);
    expect(allChains(p).map(c => c.chain)).toEqual([RETURN_A, RETURN_B, MASTER_CHAIN]);
    expect(allChains(p, { frozen: true })[0]!.instrument).toBe(instrument);
    expect(findModule(p, 'absent')).toBeNull();
    expect(masterGain(p)).toBe(1);
    expect(masterGain({ ...p, masterVolume: -80 })).toBe(0);
    expect(mixPlan(p).masterFx).toBe(false);
  });

  it('retains the original object for ineffective edits and addresses master effects independently', () => {
    const p = emptyProject();
    const track = withChainEffects(p, 0, [effect]);
    expect(chainEffects(track, 0)?.[0]).toBe(effect);
    expect(track.tracks[1]).toBe(p.tracks[1]);
    expect(withChainEffects(p, RINGS, [])).toBe(p);
    expect(withStrip(p, 25, { hpf: 500 })).toBe(p);
    expect(withStrip(p, RETURN_A + 4, { hpf: 500 })).toBe(p);
    expect(withStrip(p, RETURN_A, { lpf: null, width: null })).toBe(p);
    expect(withSlotShape(track, effect.id, { mix: NaN })).toBe(track);
    expect(withSlotShape(track, effect.id, { ms: 'mid' }).tracks[0]!.effects[0]?.ms).toBe('mid');
    const master = withChainEffects({ ...p, returns: undefined }, MASTER_CHAIN, [effect]);
    const muted = editModule(master, effect.id, d => ({ ...d, bypass: true }));
    expect(chainEffects(muted, MASTER_CHAIN)?.[0]?.bypass).toBe(true);
    expect(mixPlan(muted).masterFx).toBe(false);
    expect(mixPlan(master).masterFx).toBe(true);
  });

  it('resolves duplicate output IDs to the first match and contains cycles before normalization', () => {
    const p = emptyProject();
    const [a, b, c, d] = p.tracks;
    const project: Project = { ...p, tracks: [
      { ...a!, output: 'sub' },
      { ...b!, group: true, id: 'sub', output: 'missing' },
      { ...c!, group: true, id: 'sub' },
      { ...d!, group: true, id: 'loop', output: 'loop' },
    ] };
    expect(outputOf(project, 0)).toBe(1);
    expect(depthOf(project, 0)).toBe(1);
    expect(childrenOf(project, 1)).toEqual([0]);
    expect(outputOf(project, 3)).toBe(MASTER_CHAIN);
  });
});

describe('block ownership and re-entry', () => {
  it('round-trips an automated plan through a structured clone and keeps a silent send in the latency calculation', () => {
    const p = emptyProject();
    const points = [{ tick: 0, value: 0 }];
    const project: Project = {
      ...p,
      tracks: [
        { ...p.tracks[0]!, id: 'v', volume: -6, sends: [{ db: -6, pre: true }] },
        { ...p.tracks[1]!, id: 's', volume: 0 },
      ],
      arrangement: { ...p.arrangement!, automation: [
        { device: 'voice', param: 'volume', points },
        { device: 'mix:v', param: 'pan', points },
        { device: 'mix:s', param: 'send:ret-a', points },
        { device: 'mix:s', param: 'send:ret-b', points: [] },
      ] },
    };
    const plan = structuredClone(mixPlan(project));
    const lat = mixLatency(project, chain => chain === 1 ? 2 : 0);
    expect(lat.sends[0]).toBe(2);
    expect(lat.sends[RING_RETURNS]).toBe(0);
    expect(plan.returns).toEqual([true, false]);
    const g0 = projectGains(project);
    const g1 = projectGains(project, new Map([
      [mixAutoKey('v', 'send:ret-a'), 0],
      [mixAutoKey('s', 'send:ret-a'), 0],
    ]));
    expect(g1.sends[0]).toBe(1);
    const inputs: number[] = [];
    const graph = new MixGraph({ start(chain, t0, pcm) {
      if (chain === RETURN_A) inputs.push(...pcm);
      graph.done(chain, t0, pcm, true);
      structuredClone(pcm, { transfer: [pcm.buffer] });
    } });
    const clock = 2 ** 35;
    graph.open(clock, 2, [0, 1], plan, g0, g1, lat);
    graph.done(1, clock, new Float32Array([0, 0, 2, -2, 99, 99]));
    graph.done(0, clock, new Float32Array([1, 1, 1, 1]));
    expect(inputs).toEqual([0, 0, 1, -1]);
    expect(graph.size).toBe(0);
    graph.open(clock + 2, 2, [0, 1], plan, g0, g1, { ...NO_LATENCY, delayKeys: [0] });
    graph.failTrack(1, []);
    expect(graph.wants(1, clock + 2)).toBe(false);
    graph.clear();
    expect(graph.size).toBe(0);
  });

  it('sums only the destination span and retains direct PCM identity for zero latency', () => {
    const block = new Float32Array([1, 2, 3, 4]);
    const dst = new Float32Array(8).fill(5);
    const graph = new MixGraph({ start: () => { throw Error('unexpected bus'); } });
    expect(graph.delayDirect(1, 0, block, 2, NO_LATENCY)).toBe(block);
    const direct = new Uint8Array(RINGS).fill(1);
    const gains = new Float32Array(RINGS * 2).fill(0.5);
    mixDirect(dst, 1, [undefined, block, block], 2, direct, gains);
    expect([...dst]).toEqual([5, 5, 6, 7, 8, 9, 5, 5]);
  });

  it('reads earlier writes in aliased ring views, including at the next ring', () => {
    const dst = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const rings = [dst.subarray(0, 6), dst.subarray(2)];
    mixDirect(dst, 1, rings, 3, new Uint8Array([1, 1]), new Float32Array(4).fill(1));
    expect([...dst]).toEqual([1, 2, 8, 12, 18, 24, 32, 40]);
  });

  it('drains only a snapshot of sidechain groups and delivers a replacement exactly once', () => {
    const router = new SidechainRouter();
    const calls: string[] = [];
    router.wait(0, 9, () => {
      calls.push('old');
      router.wait(0, 9, () => calls.push('replacement'));
      router.deliver(1, 9, null);
    });
    router.wait(1, 9, () => calls.push('next'));
    router.failAll();
    expect(calls).toEqual(['old', 'next']);
    expect(router.pending).toBe(1);
    router.failTrack(0);
    router.failAll();
    expect(calls).toEqual(['old', 'next', 'replacement']);
  });

  it('shares cached silence, preserves a failed destination and keeps diagnostics resettable', () => {
    const live = new LiveFifo(1, 2);
    const dst = new Float32Array([4, -4]);
    expect(live.take(0, 1, dst)).toBeNull();
    live.push(new Float32Array([1, -1]));
    expect(live.take(0, 1)).toBeNull();
    expect([...dst]).toEqual([4, -4]);
    expect(live.take(1, 1, dst)).toBe(dst);
    expect(live.take(2, 1, dst)).toBeNull();
    expect([...dst]).toEqual([1, -1]);
    live.push(new Float32Array(10));
    expect([live.underflows, live.overflows]).toEqual([1, 1]);
    live.underflows = 0;
    live.overflows = 0;
    expect([live.underflows, live.overflows]).toEqual([0, 0]);
  });
});

describe('module lookup for parameter locks', () => {
  it('reads the first live reference across in-place edits, frozen tracks, returns and master', () => {
    const p = emptyProject();
    const first = { ...instrument, params: { gain: 1 } };
    const later = { ...instrument, params: { gain: 2 } };
    const fx = { ...effect, id: first.id };
    const effects = [effect, fx];
    const tracks = [
      { ...p.tracks[0]!, instrument: first, effects, frozen: { sample: 'clip', frames: 512 } },
      { ...p.tracks[1]!, instrument: later, effects: [] },
    ];
    const returns = [{ ...p.returns![0]!, effects: [fx] }];
    const project = { ...p, tracks, returns, masterEffects: [fx] };
    expect(findModule(project, 'voice')?.ref).toBe(first);
    tracks[0]!.instrument = { ...first, id: 'moved' };
    expect(findModule(project, 'voice')).toEqual({ chain: 0, slot: 2, ref: fx });
    effects.pop();
    expect(findModule(project, 'voice')?.ref).toBe(later);
    tracks.splice(1, 1);
    expect(findModule(project, 'voice')).toEqual({ chain: RETURN_A, slot: 1, ref: fx });
    returns[0]!.effects.length = 0;
    expect(findModule(project, 'voice')).toEqual({ chain: MASTER_CHAIN, slot: 1, ref: fx });
    project.masterEffects.length = 0;
    expect(findModule(project, 'voice')).toBeNull();
    expect(findModule({ ...project, returns: undefined, masterEffects: undefined }, 'voice')).toBeNull();
  });

  it('keeps the first matching module after loading a song with duplicate IDs', () => {
    const p = emptyProject();
    const tracks = p.tracks.map((t, i) => ({ ...t, instrument: { ...instrument, params: { gain: i } } }));
    const loaded = checkProject(JSON.parse(JSON.stringify({ ...p, tracks })));
    if (typeof loaded === 'string') throw Error(loaded);
    const normalized = normalizeProject(loaded);
    const selected = findModule(normalized, instrument.id);
    expect(selected?.ref).toBe(normalized.tracks[0]!.instrument);
    expect(selected?.ref.params.gain).toBe(0);
    const reordered = { ...normalized, tracks: [...normalized.tracks].reverse() };
    expect(findModule(reordered, instrument.id)?.ref.params.gain).toBe(tracks.length - 1);
  });

  it('stops at the first track without probing the remaining chains', () => {
    const p = emptyProject();
    const first = { ...p.tracks[0]!, instrument };
    const untouched = { ...p.tracks[1]!, get effects(): never { throw Error('unnecessary chain scan'); } };
    expect(findModule({ ...p, tracks: [first, untouched] }, instrument.id)?.ref).toBe(instrument);
  });
});

describe('capture ring transfer', () => {
  it('snapshots input before an overlapping destination is reused across a wrap', () => {
    const fifo = new LiveFifo(2, 5);
    const input = Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
    fifo.push(input);
    const shared = input.subarray(2, 8);
    expect(fifo.take(0, 3, shared)).toBe(shared);
    expect([...shared]).toEqual([1, 2, 3, 4, 5, 6]);
    fifo.push(shared);
    const out = input.subarray(0, 8);
    expect(fifo.take(3, 4, out)).toBe(out);
    expect([...out]).toEqual([7, 8, 1, 2, 3, 4, 5, 6]);
    expect(fifo.take(3, 4)).toBe(out);
  });

  it('retains odd-chunk and partial reads when another capture expands the Wasm heap', () => {
    const fifo = new LiveFifo(2, 5);
    fifo.push(new Float32Array([1, -1, 2, -2, 3, -3, 4, -4, 99]));
    const retained = fifo.take(0, 3);
    const large = new LiveFifo(512, 1 << 20);
    const block = new Float32Array(1024).fill(0.5);
    large.push(block);
    expect(large.take(0, 512)).toEqual(block);
    fifo.push(new Float32Array([5, -5, 6, -6, 7, -7, 8, -8, 9, -9, 10, -10]));
    const tooShort = new Float32Array([17, 18]);
    expect(fifo.take(3, 2, tooShort)).toEqual(new Float32Array([9, -9, 10, -10]));
    expect([...tooShort]).toEqual([17, 18]);
    expect(retained).toEqual(new Float32Array([1, -1, 2, -2, 3, -3]));
    expect(fifo.overflows).toBe(1);
  });
});
