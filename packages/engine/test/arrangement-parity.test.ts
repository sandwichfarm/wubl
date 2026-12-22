import { describe, expect, it } from 'vitest';
import {
  checkArrangement, emptyArrangement, hasRegions, mixDevice, mixStrip, newRegion, normalizeArrangement,
  normalizeAutomation, normalizeTempo, placeRegion, regionEnd, sendParam, songEnd, type Arrangement, type Region,
} from '../src/arrangement.ts';
import { contextOf, normalizeBrief, normalizeContext, normalizeTargets, sectionAt, withContext, withoutContext } from '../src/context.ts';
import { cleanLicense, cleanTag, normalizeMeta } from '../src/meta.ts';
import { directionOf, normalizeObjective } from '../src/objectives.ts';
import { emptyClip, emptyProject, type Project } from '../src/project.ts';

// Project-file examples preserve the field order and boundary cases of 7023da4.
const song = emptyProject('reference');
const check = (v: unknown): Project | null => v === song ? song : null;
const region = (id: string, startTick: number, lengthTicks: number): Region => ({ id, slot: 2, startTick, lengthTicks, offsetTicks: 7 });

describe('arrangement edit parity', () => {
  it('keeps unsorted input references, splits inline material and replaces an id outside the edit', () => {
    const clip = emptyClip('gesture');
    const old = { ...region('old', 4, 90), clip, extra: new Float32Array([0.3]) };
    const previous = region('edit', 0, 4);
    const untouched = region('other', 100, 4);
    const edit = region('edit', 15, 5);
    const lane = placeRegion([untouched, old, previous], edit);
    expect(lane).toHaveLength(4);
    expect(lane[0]).toEqual({ ...old, lengthTicks: 11 });
    expect(lane[1]).toBe(edit);
    expect(lane[2]).toEqual({ ...old, id: expect.stringMatching(/^rgn-/), startTick: 20, lengthTicks: 74, offsetTicks: 23 });
    expect(lane[2]?.clip).toBe(clip);
    expect(lane[3]).toBe(untouched);
    expect(placeRegion([old], region('short', 0, 8))[1]).toEqual({ ...old, startTick: 8, lengthTicks: 86, offsetTicks: 11 });
    expect(placeRegion([], edit)[0]).toBe(edit);
    expect(old.lengthTicks).toBe(90);
  });

  it('validates clip fields and drops invalid data before constructing host objects', () => {
    const raw: Arrangement = JSON.parse(JSON.stringify({
      lanes: [[null,
        { slot: 0, startTick: 0, lengthTicks: 10, clip: { notes: [], lengthTicks: 2, retained: true } },
        { id: 'later', slot: 1, startTick: 2, lengthTicks: 2, offsetTicks: '12' },
        { id: 'skip', slot: 4, startTick: 7, lengthTicks: 1, clip: null },
        { id: 'audio', slot: 4, startTick: 8, lengthTicks: 1, clip: { audio: {}, notes: [], lengthTicks: 1 } },
        { id: 'invalid', slot: 4, startTick: 9, lengthTicks: 1, clip: { notes: 0 } },
      ]],
      markers: [{ tick: 2, name: '123456789012345🎹' }, { tick: 2, name: 'same tick' }, null],
      loop: { startTick: 4, endTick: 8, on: 1 },
      meter: [{ bar: 2, beats: 7, unit: 8 }], tempo: [{ tick: 0, bpm: 115 }],
      automation: [{ device: 'a', param: 'b', points: [{ tick: 1, value: 2 }] }],
    }));
    expect(checkArrangement(raw)).toBe('bad timeline clip');
    const a = normalizeArrangement(raw, 2)!;
    expect(Object.keys(a)).toEqual(['lanes', 'loop', 'markers', 'meter', 'tempo', 'automation']);
    expect(a.lanes[1]).toEqual([]);
    const [left, middle, right] = a.lanes[0]!;
    expect(Object.keys(left!)).toEqual(['clip', 'id', 'slot', 'startTick', 'lengthTicks', 'offsetTicks']);
    expect(left).toEqual({ clip: { notes: [], lengthTicks: 2, retained: true }, id: expect.stringMatching(/^rgn-/), slot: 0, startTick: 0, lengthTicks: 2, offsetTicks: 0 });
    expect(middle?.offsetTicks).toBe(0);
    expect(right?.clip).toBe(left?.clip);
    expect(right?.id).not.toBe(left?.id);
    expect(right?.offsetTicks).toBe(4);
    expect(a.markers).toEqual([{ tick: 2, name: '123456789012345\ud83c' }, { tick: 2, name: 'same tick' }]);
    expect(a.loop).toEqual({ startTick: 4, endTick: 8, on: false });
    expect(checkArrangement(a)).toBeNull();
    expect(normalizeArrangement(a)).toEqual(a);
    const duplicate = region('same', 20, 1);
    const repeated = { ...a, lanes: [[region('same', 0, 4), duplicate]] };
    expect(normalizeArrangement(repeated)?.lanes).toEqual([[duplicate]]);
  });

  it('keeps the last valid point per tick, including negative zero, and lets an empty lane erase a prior one', () => {
    expect(normalizeTempo('')).toEqual([]);
    expect(normalizeTempo([null, { tick: '1', bpm: 2 }, { tick: 0, bpm: 80 }, { tick: -0, bpm: 599, ramp: 1 }]))
      .toStrictEqual([{ tick: -0, bpm: 300, ramp: 1 }]);
    const lane = { device: 'd', param: 'p', points: [{ tick: 0, value: 1 }] };
    expect(normalizeAutomation([null, {}, false, { device: 'd', param: 2 }, lane, { ...lane, points: 'bad' }])).toEqual([]);
    const last = { ...lane, points: [{ tick: 0, value: -0 }] };
    const second = { ...lane, param: 'other' };
    const input = { ...last, points: [null, { tick: null, value: 7 }, { tick: 1, value: Infinity }, ...last.points] };
    expect(normalizeAutomation([lane, second, input])).toStrictEqual([second, last]);
    expect(normalizeAutomation([{ ...lane, device: 'd\0z' }, { ...lane, param: 'z\0p' }])).toEqual([{ ...lane, param: 'z\0p' }]);
  });

  it('retains the empty song and strip API and rejection reasons', () => {
    expect(checkArrangement(undefined)).toBeNull();
    expect(checkArrangement(null)).toBe('bad arrangement');
    expect(checkArrangement({ lanes: [false] })).toBe('bad lane');
    expect(checkArrangement({ lanes: [], meter: [{}] })).toBe('bad meter');
    expect(checkArrangement({ lanes: [], tempo: {} })).toBe('bad tempo');
    expect(checkArrangement({ lanes: [], automation: 3 })).toBe('bad automation');
    expect(normalizeArrangement(undefined)).toBeUndefined();
    expect(normalizeArrangement(emptyArrangement())).toEqual(emptyArrangement());
    expect(hasRegions(undefined)).toBe(false);
    expect(songEnd(undefined)).toBe(0);
    const r = newRegion(0, 8, 24);
    const a = { ...emptyArrangement(), lanes: [[r], []] };
    expect(hasRegions(a)).toBe(true);
    expect(songEnd(a)).toBe(regionEnd(r));
    expect(mixStrip(mixDevice('a'))).toBe('a');
    expect(mixStrip('module')).toBeNull();
    expect(sendParam('return')).toBe('send:return');
  });
});

describe('creative context and metadata parity', () => {
  it('keeps publication provenance and exact JS text normalization', () => {
    const key = 'a'.repeat(64);
    const origin = { address: `30023:${key}:id`, pubkey: key, license: 'CC0-1.0', title: '  Demo\t  one ' };
    const actual = normalizeMeta({
      origin, created: 1.5, tags: ['###ÁBC', 'ábc', '# X', '𝟘'.repeat(16) + 'x'], about: '\uFEFF One\n two ',
      authors: [null, 'A\n B', 'a b'], license: 'LicenseRef-Local',
    });
    expect(JSON.stringify(actual)).toBe(JSON.stringify({
      authors: ['A B'], tags: ['ábc', ' x', '𝟘'.repeat(16)], about: 'One\n two', created: 2,
      license: 'LicenseRef-Local', origin: { ...origin, title: 'Demo one' },
    }));
    expect(cleanTag('  ###Straße\r\nΣΟΣ ')).toBe('straße σος');
    expect(cleanTag('x'.repeat(31) + '🎹')).toBe('x'.repeat(31) + '\ud83c');
    expect(cleanLicense('https://🎹🎹')).toBe('https://🎹🎹');
    expect(cleanLicense('http://wrong.test')).toBeUndefined();
    expect(normalizeMeta({ origin: { ...origin, pubkey: key.toUpperCase() } })).toBeUndefined();
  });

  it('reads dictionaries as own data properties and retains unmapped host values in revisions', () => {
    const production = Object.fromEntries([['__proto__', 'soft'], ['constructor', 'dry'], ['  ', '']]);
    expect(normalizeBrief({ production, title: '  demo ', genre: [null, '  '], bpm: Infinity }))
      .toStrictEqual({ title: '  demo ', production });
    expect(normalizeTargets({ high: { min: 2, max: -1 }, low: { max: NaN } })).toEqual({ high: { min: -1, max: 2 } });
    expect(normalizeContext({ roles: production }, check)?.roles?.['__proto__']).toBe('soft');
    const sections = [{ id: 's', name: 'chorus', startTick: 8, lengthTicks: 4 }];
    const edited = withContext(song, () => ({ sections, locks: [], roles: undefined }));
    expect(contextOf(edited)).toStrictEqual({ sections });
    expect(sectionAt(edited, 8)).toBe(sections[0]);
    expect(sectionAt(edited, 12)).toBeUndefined();
    expect(withContext(edited, () => ({}))).toStrictEqual(withoutContext(song));
    expect(contextOf(song)).toStrictEqual({});
  });

  it('validates every snapshot in order, preserves nested identity and strips only context', () => {
    const seen: unknown[] = [];
    const nested = withContext(song, () => ({ locks: ['brief'] }));
    const accept = (x: unknown) => { seen.push(x); return x === song ? nested : null; };
    const objective = {
      id: 'goal', goal: 'space', iterations: [{ project: song }, { project: 'bad' }], baseline: { project: song },
      range: { bars: [-0.5, 2.5] }, criteria: [{ text: 'bass', probe: 'level', better: 'down', from: 'wording' }],
    };
    const variants = [{ id: 'invalid', name: 'no project' }, { id: 'v', name: 'A', project: song }];
    const result = normalizeContext({ variants, objectives: [objective] }, accept)!;
    expect(seen).toEqual([undefined, song, song, 'bad', song]);
    const o = result.objectives![0]!;
    for (const p of [result.variants![0]?.project, o.iterations[0]?.project, o.baseline.project]) {
      expect(p?.tracks).toBe(song.tracks);
      expect(p).not.toHaveProperty('context');
    }
    expect(o.range?.bars).toStrictEqual([-0, 3]);
    expect(directionOf(o.criteria[0]!)).toBe('decrease');
    expect(directionOf({ ...o.criteria[0]!, better: 'up' })).toBe('increase');
    expect(directionOf({ text: 'x', probe: 'y' })).toBeUndefined();
    expect(directionOf({ text: 'x', probe: 'y', direction: 'min' })).toBe('min');
    const sparse = { ...objective, range: { bars: new Array(2) } };
    expect(normalizeObjective(sparse, check)?.range?.bars).toEqual([NaN, NaN]);
    expect(normalizeObjective({ ...sparse, range: { bars: [undefined, 1] } }, check)?.range).toBeUndefined();
    const measures = { ['__proto__']: null, constructor: 2 };
    const saved = normalizeObjective({ ...objective, baseline: { measures } }, check)!.baseline.measures;
    expect(Object.getPrototypeOf(saved)).toBeNull();
    expect(Object.keys(saved)).toEqual(['constructor']);
    expect(normalizeObjective(null, check)).toBeNull();
    expect(normalizeObjective(objective, check)).toStrictEqual(o);
  });
});
