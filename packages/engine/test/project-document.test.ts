import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { automation_mask, invalid_outputs } from '../src/generated/project.js';
import { emptyArrangement, type AutoLane } from '../src/arrangement.ts';
import {
  checkClip, checkProject, clipBars, emptyClip, emptyProject, newTrack, normalizeClip, normalizeOutputs, normalizeProject,
  projectFileJson, recordNote, sceneBarTicks, sceneLengthTicks, sceneMeter, stepNote, validFollow, type Clip, type Project, type Track,
} from '../src/project.ts';

const note = { tick: 20, dur: 80, pitch: 37, vel: 0.5 };
const clip = { id: 'clip', name: 'pattern', lengthTicks: 3840, notes: [note] };
const device = { id: 'd', kind: 'test', params: {} };

function loaded(value: unknown): Project {
  const song = checkProject(value);
  if (typeof song === 'string') throw Error(song);
  expect(song).toBe(value);
  return normalizeProject(song);
}

function legacy(state?: unknown) {
  const instrument = {
    mix: -0.5, sidechain: 'live', state, ms: 'side', ...device, bypass: false,
    params: { b: 2, bad: NaN, a: 1, missing: undefined, text: '1' },
  };
  return {
    format: 'wubl.project/1', name: 'test', bpm: 121, swing: -0, launchQuantum: Infinity,
    tracks: [{
      id: 't', extra: undefined, output: 'gone', instrument, slots: [clip, ...Array(7).fill(null)],
      volume: null, pan: -2, editor: 'tracker', editorLocked: false,
      sends: [{ db: -80 }, { db: 7, pre: true }, { db: 4 }], frozen: { sample: 'raw', frames: 480, at: Infinity },
    }],
    scenes: Array.from({ length: 8 }, (_, i) => ({ name: `${i + 1}` })),
  };
}

describe('project documents across the Rust boundary', () => {
  it('keeps state opaque, preserves insertion order and restores omitted defaults', () => {
    const pcm = new Float32Array([0.1, -0, NaN]);
    const state = Object.freeze({ pcm, values: new Map(), toJSON: () => { throw Error('opaque'); } });
    const raw = legacy(state);
    const song = loaded(raw);
    expect(Object.keys(song)).toEqual([
      'format', 'name', 'bpm', 'swing', 'launchQuantum', 'tracks', 'scenes',
      'masterVolume', 'returns', 'masterEffects', 'context', 'meta',
    ]);
    expect(song.swing).toBe(0);
    expect(song.launchQuantum).toBe(3840);
    expect(song.masterVolume).toBe(0);
    expect(song.scenes).toHaveLength(16);
    expect(song.returns?.map(b => b.id)).toEqual(['ret-a', 'ret-b']);
    const track = song.tracks[0]!;
    expect(Object.keys(track)).toEqual([
      'id', 'extra', 'instrument', 'slots', 'volume', 'pan', 'name', 'color', 'effects', 'mute', 'solo',
      'editor', 'editorLocked', 'sends', 'frozen',
    ]);
    expect(track).toMatchObject({
      name: '1', volume: -70, pan: -1, frozen: { sample: 'raw', frames: 480 },
      sends: [null, { db: 6, pre: true }], editor: 'tracker', editorLocked: false,
    });
    expect(track.frozen).not.toHaveProperty('at');
    expect(Object.keys(track.instrument!)).toEqual(['state', 'id', 'kind', 'params', 'bypass', 'mix', 'ms', 'sidechain']);
    expect(track.instrument?.params).toEqual({ b: 2, a: 1 });
    expect(track.instrument?.mix).toBe(0);
    expect(track.instrument?.state).toBe(state);
    expect(track.slots[0]?.notes[0]).toBe(note);
    expect(track.slots).toHaveLength(16);
    expect(raw.tracks[0]?.slots).toHaveLength(8);
    expect(raw.tracks[0]?.output).toBe('gone');
  });

  it('writes legacy rows consistently across variant, baseline and iteration snapshots', () => {
    const song = loaded(legacy({ text: '🎛️' }));
    const saved = (snapshot: Project) => projectFileJson({
      ...song,
      context: {
        variants: [{ id: 'v', name: 'variant', at: 1, by: 'you', project: song }],
        objectives: [{
          id: 'o', goal: 'contrast', preserve: [], evaluate: [], max_iterations: 2, by: 'you', at: 1,
          status: 'done', criteria: [], keep: [], baseline: { measures: {}, project: song },
          iterations: [{ n: 1, at: 2, note: 'test', measures: {}, drift: {}, project: snapshot }],
        }],
      },
    });
    const compact = saved(song);
    const full = saved({ ...song, scenes: song.scenes.map((s, i) => i === 8 ? { name: 'new' } : s) });
    // Exact UTF-8 bytes from the pre-port writer at 7023da4.
    expect([compact, full].map(file => createHash('sha256').update(file).digest('hex'))).toEqual([
      '6839fb0165e5274047a03c078ecda0a757b54223f6f7a24fedb92ebbe7671239',
      '821d2a201fd5119dff4df9735443c131f01166e19a72597f8ae88a9b153e1a29',
    ]);
    for (const [file, count] of [[compact, 8], [full, 16]] as const) {
      const current: Project = JSON.parse(file);
      const objective = current.context!.objectives![0]!;
      const copies = [current, current.context!.variants![0]!.project, objective.baseline.project!, objective.iterations[0]!.project!];
      expect(copies.map(p => p.scenes.length)).toEqual(Array(4).fill(count));
      expect(copies.map(p => p.tracks[0]!.slots.length)).toEqual(Array(4).fill(count));
      expect(file).toBe(JSON.stringify(current, null, 1));
      expect(projectFileJson(loaded(current))).toBe(file);
    }
  });

  it('prevents older readers from losing material', () => {
    const p = emptyProject();
    const arr = emptyArrangement();
    const region = { id: 'r', startTick: 0, slot: 0, offsetTicks: 0, lengthTicks: 960 };
    const withSlot = (at: number, value: Clip): Project => ({
      ...p, tracks: p.tracks.map(t => ({ ...t, slots: t.slots.map((c, i) => i === at ? value : c) })),
    });
    const meter = { beats: 5, unit: 4 as const };
    const cases: Project[] = [
      { ...p, tracks: Array(33).fill(p.tracks[0]) },
      { ...p, scenes: p.scenes.map((s, i) => i === 15 ? { ...s, follow: undefined } : s) },
      { ...p, arrangement: { ...arr, meter: [{ ...meter, bar: 1 }] } },
      { ...p, arrangement: { ...arr, lanes: [[{ ...region, clip }]] } },
      { ...p, arrangement: { ...arr, lanes: [[{ ...region, slot: 8 }]] } },
      withSlot(0, { ...clip, meter }), withSlot(8, clip),
    ];
    for (const song of cases) expect(projectFileJson(song)).toBe(JSON.stringify(song, null, 1));
    expect(JSON.parse(projectFileJson(withSlot(7, clip))).scenes).toHaveLength(8);
  });

  it('reads mixed scene grids and preserves unrecorded objective iterations', () => {
    const p = emptyProject();
    const metered: Clip = { ...clip, meter: { beats: 2, unit: 4 } };
    expect(clipBars(metered)).toBe(2);
    expect(clipBars(clip)).toBe(1);
    const first = { ...p.tracks[0]!, slots: [metered, ...p.tracks[0]!.slots.slice(1)] };
    const mixed = { ...p, tracks: [first, ...p.tracks.slice(1)] };
    expect(sceneLengthTicks(mixed, 0)).toBe(3840);
    expect(sceneMeter(mixed, 0)).toBe(metered.meter);
    expect(sceneBarTicks(mixed, 0)).toBe(1920);
    expect(sceneBarTicks(mixed, 1)).toBe(3840);
    expect(sceneLengthTicks(p, 0)).toBe(0);
    const file = projectFileJson({
      ...p, context: { objectives: [{
        id: 'todo', goal: 'a quieter bridge', preserve: [], evaluate: [], max_iterations: 2, by: 'you', at: 1,
        status: 'open', criteria: [], keep: [], baseline: { measures: {} }, iterations: [],
      }] },
      arrangement: { ...emptyArrangement(), lanes: [[
        { id: 'r', startTick: 0, slot: 1, offsetTicks: 0, lengthTicks: 960 },
        { id: 'q', startTick: 960, slot: 0, offsetTicks: 0, lengthTicks: 960 },
      ]] },
    });
    const parsed: Project = JSON.parse(file);
    expect(parsed.scenes).toHaveLength(8);
    expect(parsed.context?.objectives?.[0]?.baseline).toEqual({ measures: {} });
  });
});

describe('tracks and clips across the Rust boundary', () => {
  it('resolves group paths by last id while retaining every unchanged track', () => {
    const source = { ...newTrack(0), id: 'same', output: 'middle' };
    const via = { ...newTrack(1, { group: true }), id: 'middle', output: 'same' };
    const target = { ...newTrack(2, { group: true }), id: 'same' };
    const other = { ...newTrack(3), output: 'middle' };
    const tracks = [source, via, target, other];
    const valid = normalizeOutputs(tracks);
    expect(valid[0]).not.toHaveProperty('output');
    for (const i of [1, 2, 3]) expect(valid[i]).toBe(tracks[i]);
    const broken: Track[] = [source, via, { ...target, output: 'missing' }, other];
    expect(normalizeOutputs(broken).every(t => !('output' in t))).toBe(true);
    expect(source.output).toBe('middle');
    expect(normalizeOutputs([target])[0]).toBe(target);
  });

  it('filters automation against actual strip, return, device and send ids', () => {
    const p = emptyProject();
    const lane = (device: string, param: string): AutoLane => ({ device, param, points: [{ tick: 0, value: 1 }] });
    const keep = [lane('d', 'x'), lane('mix:t', 'volume'), lane('mix:t', 'send:ret-a'), lane('mix:ret-a', 'pan')];
    const drop = [lane('mix:t', 'send:gone'), lane('mix:t', 'send:t'), lane('mix:t', 'width'), lane('mix:ret-a', 'send:ret-b'), lane('gone', 'x')];
    const song: Project = { ...p, tracks: [{ ...p.tracks[0]!, id: 't', instrument: device }, p.tracks[1]!] };
    const withLanes = (automation: AutoLane[]) => loaded({ ...song, arrangement: { ...emptyArrangement(2), automation } });
    expect(withLanes([...keep, ...drop]).arrangement?.automation).toEqual(keep);
    expect(withLanes(drop).arrangement).not.toHaveProperty('automation');
  });

  it('restores a sampler, its audio clip and group strip without reviving invalid snapshots', () => {
    const p = legacy();
    const sample = 'sha256:' + 'c'.repeat(64);
    const audio = { sample, start: 0, frames: 48000, gain: -3, bpm: 120 };
    const zones = [{ sample, root: 36, lo: 0, hi: 127, frames: 48000 }];
    const instrument = { ...device, keymap: { zones } };
    const track = {
      ...p.tracks[0], instrument, output: 'g', slots: [{ ...clip, audio, notes: [stepNote(0, 0)] }, ...Array(7).fill(null)],
      effects: [{ ...device, id: 'fx' }], sends: [{ db: -6 }],
    };
    const song = loaded({
      ...p, tracks: [track, { ...track, group: true, id: 'g', output: undefined, hpf: 80, lpf: 10000, width: 0.5 }],
      masterEffects: [{ ...device, id: 'limiter' }], arrangement: { lanes: [] },
      scenes: p.scenes.map(s => ({ ...s, follow: { bars: 4, action: 'next', chance: 0 } })),
      context: { variants: [{ id: 'v', name: 'dropped', by: 'you', at: 1, project: { format: 'bogus' } }] },
    });
    const [sampler, group] = song.tracks;
    expect(sampler?.instrument?.keymap?.zones).toMatchObject(zones);
    expect(sampler?.slots[0]?.audio).toEqual(audio);
    expect(sampler?.slots[0]?.notes[0]).toEqual({ tick: 0, dur: 240, pitch: 36, vel: 0.8 });
    expect(sampler?.sends).toEqual([{ db: -6 }, null]);
    expect(sampler?.output).toBe('g');
    expect(group).toMatchObject({ group: true, instrument: null, hpf: 80, lpf: 10000, width: 0.5 });
    expect(group?.slots.every(c => c === null)).toBe(true);
    expect(group).not.toHaveProperty('frozen');
    expect(song.scenes[0]?.follow?.chance).toBe(0);
    expect(song.context?.variants).toBeUndefined();
  });

  it('keeps note identity while replacing duplicates and preserving parameter locks', () => {
    const lock = { id: 'p:volume', value: 0.3 };
    const held = { ...note, tick: 0, pitch: 35, fx: [lock, { id: '', value: 1 }] };
    const source = { ...emptyClip(), notes: [note, held, { ...held, pitch: 40 }, { ...held, pitch: 40 }] };
    const take = recordNote(source, { startTick: -120, endTick: 1, pitch: 40, vel: 2 }, 240);
    expect(take.notes).toHaveLength(3);
    expect(take.notes[0]).toBe(held);
    expect(take.notes[1]).toEqual({ tick: 0, pitch: 40, dur: 240, vel: 1 });
    expect(take.notes[2]).toBe(note);
    const clean = normalizeClip(take);
    expect(clean.notes[0]?.fx).toHaveLength(1);
    expect(clean.notes[0]?.fx?.[0]).toBe(lock);
    expect(clean.notes[2]).toBe(note);
    expect(source.notes).toHaveLength(4);
  });
});

describe('hand-edited project files', () => {
  it('keeps first-error precedence across nested records', () => {
    const p = legacy();
    const badBus = { ...p, returns: [{ effects: [{ ...device, bypass: 0 }] }] };
    expect(checkProject({ ...badBus, bpm: '120' })).toBe('bad bpm');
    expect(checkProject({ ...badBus, arrangement: { lanes: 'x' } })).toBe('bad lanes');
    expect(checkProject({ ...badBus, masterEffects: 'bad' })).toBe('bad master chain');
    expect(checkProject({ ...badBus, tracks: [null] })).toBe('bad bypass');
    expect(checkProject({ ...p, returns: [undefined] })).toBe('bad bus device');
    expect(checkProject({ ...p, returns: [null] })).toBeTypeOf('object');
    expect(checkProject({ ...p, masterVolume: null })).toBe('bad master volume');
    expect(checkProject({ ...p, bpm: NaN })).toBeTypeOf('object');
  });

  it('accepts sparse return chains and rejects malformed master devices', () => {
    const p = legacy();
    const effects = [device, device];
    const returns = [{ effects }, { effects }];
    delete effects[0];
    delete returns[0];
    expect(checkProject({ ...p, returns })).toBeTypeOf('object');
    expect(checkProject({ ...p, masterEffects: [{ ...device, bypass: Symbol('bad') }] })).toBe('bad bypass');
    expect(checkProject(null)).toBe('not an object');
    expect(checkProject({ ...p, tracks: [null] })).toBe('bad track');
    expect(checkClip({ ...clip, meter: { unit: 5, beats: 4 } })).toBe('bad clip meter');
    expect(checkClip({ ...clip, meter: { unit: 4, beats: 4 } })).toBeNull();
  });

  it('normalizes missing storage fields without inventing automation targets', () => {
    const base = legacy();
    const early = {
      ...base, name: null,
      tracks: [{ ...base.tracks[0], id: '', instrument: { id: 'd', kind: 'test' }, frozen: { sample: 'raw', frames: 480, at: 3 } }],
      scenes: base.scenes.map(s => ({ ...s, follow: { bars: 4, action: 'prev' } })),
      arrangement: { lanes: [], automation: [{ device: 'mix:ret-a', param: 'volume', points: [{ tick: 0, value: 1 }] }] },
    };
    const song = loaded(early);
    expect(song.name).toBe('untitled');
    expect(song.tracks[0]?.instrument?.params).toEqual({});
    expect(song.tracks[0]?.frozen?.at).toBe(3);
    expect(song.scenes[0]?.follow).toEqual({ bars: 4, action: 'prev' });
    expect(song.arrangement?.automation).toBeUndefined();
    const restored = loaded({ ...early, returns: [{ name: '', id: '' }] });
    expect(restored.returns?.[0]).toMatchObject({ name: 'A', id: 'ret-a', color: '#19D3E6' });
    const broken = JSON.parse(JSON.stringify({ ...clip, notes: [{ ...note, fx: 'x' }, { ...note, fx: [] }] }));
    expect(normalizeClip(broken).notes).toEqual([note, note]);
  });

  it('distinguishes missing fields from invalid values and strict integers', () => {
    const p = legacy();
    const withTrack = (patch: Record<string, unknown>) => checkProject({ ...p, tracks: [{ ...p.tracks[0], ...patch }] });
    expect(withTrack({ editor: null })).toBe('bad editor');
    expect(withTrack({ instrument: { id: 'missing-kind' } })).toBe('bad device');
    expect(withTrack({ slots: [{ ...clip, audio: {} }, ...Array(7).fill(null)] })).toBe('bad audio sample');
    expect(checkProject({ ...p, scenes: p.scenes.map(s => ({ ...s, follow: null })) })).toBe('bad scene follow');
    expect(checkClip({ ...clip, torus: {} })).toBe('bad Torus performance');
    expect(withTrack({ sends: 'x', group: 1 })).toBe('bad sends');
    expect(withTrack({ group: null, output: 1 })).toBe('bad group');
    expect(withTrack({ frozen: { sample: 'ok', frames: '1' } })).toBe('bad freeze');
    expect(withTrack({ effects: [{ ...device, sidechain: null }] })).toBe('bad sidechain');
    expect(checkClip({ ...clip, lengthTicks: Number.MAX_SAFE_INTEGER + 1 })).toBe('bad clip');
    expect(checkClip({ ...clip, notes: [null] })).toBe('bad note');
    expect(checkClip({ ...clip, notes: [{ fx: null }] })).toBe('bad note fx');
    expect(validFollow({ action: 'any', bars: 64, chance: 0 })).toBe(true);
    expect(validFollow({ action: 'any', bars: 64, chance: null })).toBe(false);
  });
});


describe('project boundary cases in the compiled engine', () => {
  it('rejects incompatible list capacities, lock types and malformed device links', () => {
    const p = legacy();
    const check = (patch: Record<string, unknown>) => checkProject({ ...p, tracks: [{ ...p.tracks[0], ...patch }] });
    expect(checkProject({ ...p, tracks: [] })).toBe('bad tracks');
    expect(checkProject({ ...p, scenes: p.scenes.slice(1) })).toBe('bad scenes');
    expect(checkProject({ ...p, returns: Array(9).fill(null) })).toBe('bad returns');
    expect(checkProject({ ...p, masterEffects: [{ id: 1 }] })).toBe('bad bus device');
    expect(check({ slots: [] })).toBe('bad slots');
    expect(check({ editorLocked: 'true' })).toBe('bad editor lock');
    expect(check({ effects: Array(9).fill(device) })).toBe('too many effects');
    expect(check({ output: 1 })).toBe('bad output');
    expect(check({ frozen: { sample: '', frames: 1 } })).toBe('bad freeze');
    expect(validFollow({ action: 'next', bars: 0 })).toBe(false);
    expect(validFollow({ action: 'next', bars: 1.5 })).toBe(false);
    expect(checkClip({ ...clip, lengthTicks: 1.5 })).toBe('bad clip');
  });

  it('retains the original row count before import and defaults non-finite controls', () => {
    const p = legacy();
    const original = checkProject(p);
    if (typeof original === 'string') throw Error(original);
    expect(projectFileJson(original)).toBe(JSON.stringify(p, null, 1));
    const song = loaded({
      ...p, swing: Infinity, launchQuantum: -1,
      tracks: [{
        ...p.tracks[0], volume: NaN, instrument: { ...device, mix: 1 }, sends: [{ db: -9 }, { db: -3 }],
        effects: [{ ...device, id: 'fx', mix: Infinity }],
      }],
    });
    expect(song).toMatchObject({ swing: 0, launchQuantum: 3840 });
    expect(song.tracks[0]).toMatchObject({ volume: -6, sends: [{ db: -9 }, { db: -3 }] });
    expect(song.tracks[0]?.instrument).not.toHaveProperty('mix');
    expect(song.tracks[0]?.effects[0]).not.toHaveProperty('mix');
  });

  it('preserves invalid timing sentinels in a recording and falls back to one tick for zero grid', () => {
    const take = { startTick: 1.5, endTick: 2, pitch: 60, vel: 0.3 };
    expect(recordNote(clip, take, 0).notes[0]).toMatchObject({ tick: 2, dur: 1 });
    const invalid = recordNote(clip, { ...take, endTick: NaN, vel: NaN }, 1);
    expect(invalid.notes[0]).toMatchObject({ dur: NaN, vel: NaN });
    const malformed = recordNote({ ...clip, lengthTicks: NaN, notes: [] }, take, 1);
    expect(malformed.notes[0]).toMatchObject({ tick: NaN, dur: NaN });
  });

  it('drops non-group outputs and denies malformed numeric source tables', () => {
    const target = newTrack(1);
    const [source] = normalizeOutputs([{ ...newTrack(0), output: target.id }, target]);
    expect(source).not.toHaveProperty('output');
    expect(invalid_outputs([1, 0], [], [1])).toEqual(new Uint8Array([1, 1]));
    expect(automation_mask([0, 0xffffffff], [0], [0], [0, 0, 0, 0xffffffff, 0, 0])).toEqual(new Uint8Array([0, 0]));
  });
});
