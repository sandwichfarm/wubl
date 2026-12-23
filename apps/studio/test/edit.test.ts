import { describe, expect, it } from 'vitest';
import { emptyClip, emptyProject, mixDevice, newRegion, SCENES, TICKS_PER_BAR, type Project } from '@wubl/engine';
import { clearTrack, deleteScene, deleteTrack, dropClip, dropModule, dropOrder, dropScene, dropTrack, insertModule, insertScene, splitRegion } from '../src/edit.ts';

const BAR = TICKS_PER_BAR;
const clip = (name: string) => ({ ...emptyClip(name, 1) });
/** Tracks 0..2 with an instrument and clips; scene rows 0..2 filled. */
function song(): Project {
  const p = emptyProject('t');
  const tracks = p.tracks.map((t, i) => (i < 3 ? {
    ...t, name: `T${i}`,
    instrument: { id: `inst-${i}`, kind: 'poly', params: { cutoff: i / 10 } },
    effects: i === 0 ? [{ id: 'fx-a', kind: 'fx-delay', params: {} }] : [],
    slots: t.slots.map((_, r) => (r < 3 ? clip(`C${i}${r}`) : null)),
  } : t));
  const lanes = tracks.map((_, i) => (i === 0 ? [{ ...newRegion(1, 0, BAR), id: 'r0' }] : []));
  return { ...p, tracks, scenes: p.scenes.map((s, r) => ({ name: `S${r}` })), arrangement: { lanes, markers: [], loop: { startTick: 0, endTick: 4 * BAR, on: false } } };
}
const names = (p: Project, t: number) => p.tracks[t]!.slots.map((c) => c?.name ?? '-');
const ok = (r: Project | string): Project => { if (typeof r === 'string') throw new Error(r); return r; };

describe('drop order', () => {
  it('moves land exactly where dropped', () => {
    expect(dropOrder(5, 0, 3, false)).toEqual([1, 2, 3, 0, 4]);
    expect(dropOrder(5, 4, 1, false)).toEqual([0, 4, 1, 2, 3]);
    expect(dropOrder(5, 2, 2, false)).toBeNull();
  });
  it('copies take the place they are dropped on and use up a spare', () => {
    expect(dropOrder(5, 0, 1, true, 3)).toEqual([0, { copy: 0 }, 1, 2, 4]);
    expect(dropOrder(5, 0, 5, true, 4)).toEqual([0, 1, 2, 3, { copy: 0 }]);
    expect(dropOrder(5, 0, 1, true)).toBeNull();
  });
});

describe('clips', () => {
  it('a move swaps, a copy replaces with a new id', () => {
    const p = song();
    const moved = ok(dropClip(p, { track: 0, slot: 0 }, { track: 0, slot: 2 }, false));
    expect(names(moved, 0).slice(0, 3)).toEqual(['C02', 'C01', 'C00']);
    const copied = ok(dropClip(p, { track: 0, slot: 0 }, { track: 1, slot: 5 }, true));
    expect(copied.tracks[1]!.slots[5]!.name).toBe('C00');
    expect(copied.tracks[1]!.slots[5]!.id).not.toBe(p.tracks[0]!.slots[0]!.id);
    expect(copied.tracks[0]!.slots[0]).toBe(p.tracks[0]!.slots[0]);
  });
  it('a same-track move keeps timeline regions on their clip', () => {
    const p = song();
    const moved = ok(dropClip(p, { track: 0, slot: 1 }, { track: 0, slot: 6 }, false));
    expect(moved.arrangement!.lanes[0]![0]!.slot).toBe(6);
  });
});

describe('scenes', () => {
  it('duplicating a scene inserts a copy below, using up an empty row', () => {
    const p = song();
    const d = ok(dropScene(p, 1, 2, true));
    expect(names(d, 0).slice(0, 5)).toEqual(['C00', 'C01', 'C01', 'C02', '-']);
    expect(d.scenes[2]!.name).toBe('S1 2');
    expect(d.tracks[0]!.slots[2]!.id).not.toBe(d.tracks[0]!.slots[1]!.id);
  });
  it('moving a scene carries its regions along', () => {
    const p = song();
    const m = ok(dropScene(p, 1, 0, false));
    expect(names(m, 0).slice(0, 3)).toEqual(['C01', 'C00', 'C02']);
    expect(m.arrangement!.lanes[0]![0]!.slot).toBe(0);
  });
  it('refuses to copy when every row is in use', () => {
    const p = song();
    const full = { ...p, tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, slots: t.slots.map((c, r) => c ?? clip(`X${r}`)) } : t)) };
    expect(typeof dropScene(full, 0, 1, true)).toBe('string');
  });
  it('preserves independent regions when their originating scene or clip slot moves or goes away', () => {
    const p = song();
    const detached = { ...newRegion(1, BAR, BAR), clip: clip('INDEPENDENT') };
    const q = { ...p, arrangement: { ...p.arrangement!, lanes: p.arrangement!.lanes.map((l, i) => i ? l : [...l, detached]) } };
    expect(deleteScene(q, 1).arrangement!.lanes[0]).toEqual([detached]);
    expect(ok(dropScene(q, 1, 0, false)).arrangement!.lanes[0]![1]).toBe(detached);
    expect(ok(dropClip(q, { track: 0, slot: 1 }, { track: 0, slot: 6 }, false)).arrangement!.lanes[0]![1]).toBe(detached);
  });

  it('insert and delete shift rows while keeping the full grid', () => {
    const p = song();
    const ins = ok(insertScene(p, 1));
    expect(names(ins, 0).slice(0, 4)).toEqual(['C00', '-', 'C01', 'C02']);
    expect(ins.arrangement!.lanes[0]![0]!.slot).toBe(2);
    const del = deleteScene(p, 1);
    expect(names(del, 0)).toEqual(['C00', 'C02', ...Array(SCENES - 2).fill('-')]);
    expect(del.scenes).toHaveLength(SCENES);
    expect(del.arrangement!.lanes[0]).toEqual([]);
  });
});

describe('tracks', () => {
  it('drops automation for the deleted strip, instrument and effects while keeping the next track’s lanes', () => {
    const p = song();
    const points = [{ tick: 0, value: 0.4 }];
    const keep = { device: 'inst-1', param: 'cutoff', points };
    const automation = [
      { device: mixDevice(p.tracks[0]!.id), param: 'pan', points },
      { device: 'inst-0', param: 'cutoff', points },
      { device: 'fx-a', param: 'mix', points },
      keep,
    ];
    const songWithLanes = { ...p, arrangement: { ...p.arrangement!, automation } };
    const first = ok(deleteTrack(songWithLanes, 0));
    expect(first.arrangement!.automation).toEqual([keep]);
    expect(first.tracks[0]!.instrument?.id).toBe(keep.device);
    const second = ok(deleteTrack(first, 0));
    expect(second.arrangement).not.toHaveProperty('automation');
    expect(songWithLanes.arrangement.automation).toHaveLength(4);
  });

  it('duplicating a track copies modules (new ids, same params), clips and lane', () => {
    const p = song();
    const d = ok(dropTrack(p, 0, 1, true));
    const [a, b] = [d.tracks[0]!, d.tracks[1]!];
    expect(b.name).toBe('T0');
    expect(b.instrument!.id).not.toBe(a.instrument!.id);
    expect(b.instrument!.params).toEqual(a.instrument!.params);
    expect(b.effects[0]!.id).not.toBe('fx-a');
    expect(d.tracks[2]!.name).toBe('T1');
    // There is room to grow: the copy is a new track.
    expect(d.tracks).toHaveLength(9);
    expect(d.arrangement!.lanes[1]).toHaveLength(1);
    expect(d.arrangement!.lanes[1]![0]!.id).not.toBe('r0');
  });
  it('moving a track takes its lane along', () => {
    const p = song();
    const m = ok(dropTrack(p, 0, 2, false));
    expect(m.tracks.map((t) => t.name).slice(0, 3)).toEqual(['T1', 'T2', 'T0']);
    expect(m.arrangement!.lanes[2]![0]!.id).toBe('r0');
  });
  it('clearing keeps the place', () => {
    const c = clearTrack(song(), 0);
    expect(c.tracks[0]!.instrument).toBeNull();
    expect(c.tracks[0]!.slots.every((x) => !x)).toBe(true);
    expect(c.arrangement!.lanes[0]).toEqual([]);
  });
});

describe('modules', () => {
  it('reorders and copies effects, eight at most', () => {
    let p = ok(insertModule(song(), { id: 'fx-b', kind: 'fx-filter', params: {} }, 'effect', { track: 0, slot: 0 }));
    expect(p.tracks[0]!.effects.map((e) => e.id)).toEqual(['fx-a', 'fx-b']);
    p = ok(dropModule(p, { track: 0, slot: 2 }, { track: 0, slot: 1 }, false));
    expect(p.tracks[0]!.effects.map((e) => e.id)).toEqual(['fx-b', 'fx-a']);
    // A copy into the same chain fits while it has room; at eight effects it is refused.
    let full = p;
    while (full.tracks[0]!.effects.length < 8) full = ok(dropModule(full, { track: 0, slot: 1 }, { track: 0, slot: 3 }, true));
    expect(typeof dropModule(full, { track: 0, slot: 1 }, { track: 0, slot: 3 }, true)).toBe('string');
    const c = ok(dropModule(p, { track: 0, slot: 1 }, { track: 1, slot: 0 }, true));
    expect(c.tracks[1]!.effects[0]!.kind).toBe('fx-filter');
    expect(c.tracks[0]!.effects).toHaveLength(2);
  });
  it('moves an instrument by swapping, copies one by replacing', () => {
    const p = song();
    const s = ok(dropModule(p, { track: 0, slot: 0 }, { track: 1, slot: 0 }, false));
    expect([s.tracks[0]!.instrument!.id, s.tracks[1]!.instrument!.id]).toEqual(['inst-1', 'inst-0']);
    const c = ok(dropModule(p, { track: 0, slot: 0 }, { track: 5, slot: 0 }, true));
    expect(c.tracks[5]!.instrument!.params).toEqual({ cutoff: 0 });
    expect(c.tracks[0]!.instrument!.id).toBe('inst-0');
  });
});

describe('regions', () => {
  it('split keeps the music where it was', () => {
    const lane = [{ ...newRegion(0, BAR, 4 * BAR), id: 'a' }];
    const out = splitRegion(lane, 'a', 2.5 * BAR, 2 * BAR)!;
    expect(out.map((r) => [r.startTick, r.lengthTicks, r.offsetTicks])).toEqual([[BAR, 1.5 * BAR, 0], [2.5 * BAR, 2.5 * BAR, 1.5 * BAR]]);
    expect(splitRegion(lane, 'a', BAR, 2 * BAR)).toBeNull();
  });
});
