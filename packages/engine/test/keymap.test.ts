import { describe, expect, it } from 'vitest';
import type { DeviceEvent } from '@wubl/protocol';
import { emptyProject, checkProject, normalizeProject, type Clip, type Project } from '../src/project.ts';
import { Scheduler } from '../src/scheduler.ts';
import { PPQ as TICKS_PER_BEAT, TICKS_PER_BAR } from '../src/time.ts';
import { autoKeymap, checkKeymap, keymapZone, normalizeKeymap, zonesAt, type Keymap } from '../src/keymap.ts';

const id = (c: string) => `sha256:${c.repeat(64)}`;
const [A, B, C, D] = ['a', 'b', 'c', 'd'].map(id) as [string, string, string, string];

/** A piano-ish map: C2 and C3 roots, two velocity layers at C3, two round-robin alternatives in the loud layer. */
const map: Keymap = normalizeKeymap({
  zones: [
    { sample: A, frames: 1000, root: 36, lo: 0, hi: 41 },
    { sample: B, frames: 2000, root: 48, lo: 42, hi: 127, vhi: 0.499 },
    { sample: C, frames: 3000, root: 48, lo: 42, hi: 127, vlo: 0.5 },
    { sample: D, frames: 4000, root: 48, lo: 42, hi: 127, vlo: 0.5, tune: -20, gain: -6 },
  ],
});

describe('keymap', () => {
  it('picks zones by key and velocity', () => {
    expect(zonesAt(map, 30, 1)).toEqual([0]);
    expect(zonesAt(map, 60, 0.3)).toEqual([1]);
    expect(zonesAt(map, 60, 0.9)).toEqual([2, 3]);
    expect(zonesAt(map, 41, 0.9)).toEqual([0]);
  });

  it('transposes from the root, applies tune and gain, and round-robins alternatives in order', () => {
    const rr = new Map<string, number>();
    const a = keymapZone(map, 50, 0.9, rr)!, b = keymapZone(map, 50, 0.9, rr)!, c = keymapZone(map, 50, 0.9, rr)!;
    expect([a.sample, b.sample, c.sample]).toEqual([C, D, C]);
    expect(a.semis).toBe(2);
    expect(b.semis).toBeCloseTo(2.2, 6);
    expect(b.gain).toBeCloseTo(Math.pow(10, -6 / 20), 6);
    expect(keymapZone(map, 30, 0.2, rr)).toMatchObject({ sample: A, frames: 1000, semis: -6 });
  });

  it('scales regions to the device rate', () => {
    const z = keymapZone(normalizeKeymap({ zones: [{ sample: A, start: 480, frames: 4800, root: 60, lo: 0, hi: 127 }] }), 60, 1, new Map(), 96000)!;
    expect(z).toMatchObject({ start: 960, frames: 9600 });
  });

  it('random round robin is seeded: the same notes pick the same zones', () => {
    const k = { ...map, rr: 'random' as const };
    const seq = () => { const rr = new Map<string, number>(); return Array.from({ length: 12 }, () => keymapZone(k, 60, 1, rr)!.sample); };
    expect(seq()).toEqual(seq());
    expect(new Set(seq()).size).toBe(2);
  });

  it('validates untrusted keymaps', () => {
    expect(checkKeymap(map)).toBeNull();
    expect(checkKeymap({ zones: [{ sample: 'x', frames: 1, root: 60, lo: 0, hi: 1 }] })).toMatch(/sample/);
    expect(checkKeymap({ zones: [{ sample: A, root: 60, lo: 0, hi: 1 }] })).toMatch(/range/);
    expect(checkKeymap({ zones: 'no' })).toMatch(/zones/);
    expect(normalizeKeymap({ zones: [{ sample: A, frames: 10, root: 60.4, lo: 80, hi: 20, vlo: 0.9, vhi: 0.1 }] }).zones[0]).toEqual({ sample: A, frames: 10, root: 60, lo: 20, hi: 80, vlo: 0.1, vhi: 0.9 });
  });

  it('auto-maps: key ranges between roots, velocity layers by loudness, round robin within a layer', () => {
    const k = autoKeymap([
      { sample: A, frames: 10, root: 36, level: -12 },
      { sample: B, frames: 10, root: 48, level: -20 },
      { sample: C, frames: 10, root: 48, level: -8 },
      { sample: D, frames: 10, root: 48, level: -7 },
    ]);
    expect(k.zones.map((z) => [z.sample, z.lo, z.hi, z.vlo ?? 0, z.vhi ?? 1])).toEqual([
      [A, 24, 42, 0, 1],
      [B, 43, 60, 0, 0.499],
      [C, 43, 60, 0.5, 1],
      [D, 43, 60, 0.5, 1],
    ]);
  });

  it('auto-maps unpitched samples (a kit) one key each', () => {
    const k = autoKeymap([{ sample: A, frames: 1, root: null, level: null }, { sample: B, frames: 1, root: null, level: null }], { base: 36 });
    expect(k.zones.map((z) => [z.lo, z.hi, z.root])).toEqual([[36, 36, 36], [37, 37, 37]]);
  });
});

describe('scheduler and keymaps', () => {
  function project(k: Keymap): Project {
    const p = emptyProject();
    const notes = [0, 1, 2, 3].map((b) => ({ tick: b * TICKS_PER_BEAT, dur: TICKS_PER_BEAT / 2, pitch: 60, vel: 1 }));
    const clip: Clip = { id: 'c', name: 'KEYS', lengthTicks: TICKS_PER_BAR, notes };
    return { ...p, bpm: 120, tracks: p.tracks.map((t, i) => (i ? t : { ...t, instrument: { id: 'smp', kind: 'sampler', params: {}, keymap: k }, slots: t.slots.map((c, j) => (j ? c : clip)) })) };
  }
  const collect = (s: Scheduler, blocks: number) => { const evs: DeviceEvent[] = []; for (let b = 0; b < blocks; b++) evs.push(...s.next().notes[0]!); return evs; };

  it('note clips play through the keymap: a zone right before each note-on, round robin in turn', () => {
    const s = new Scheduler(project(map), 48000, 512);
    s.launch(0, 0);
    const evs = collect(s, 200);
    const ons = evs.filter((e) => e.kind === 'on');
    expect(ons.length).toBeGreaterThanOrEqual(4);
    const zs = ons.map((on) => evs[evs.indexOf(on) - 1]!);
    expect(zs.every((z) => z.kind === 'zone')).toBe(true);
    expect(zs.slice(0, 4).map((z) => (z.kind === 'zone' ? z.sample : null))).toEqual([C, D, C, D]);
  });

  it('round robin starts over when the transport starts, so renders repeat', () => {
    const first = (s: Scheduler) => { s.play(0); s.launch(0, 0); const e = collect(s, 30).find((x) => x.kind === 'zone'); return e?.kind === 'zone' ? e.sample : null; };
    const s = new Scheduler(project(map), 48000, 512);
    const a = first(s);
    collect(s, 20);
    s.stop(); collect(s, 4);
    expect(first(s)).toBe(a);
  });

  it('live notes get their zone too', () => {
    const s = new Scheduler(project(map), 48000, 512);
    s.live(0, { kind: 'on', note: 30, vel: 0.5 });
    const evs = collect(s, 1);
    expect(evs.map((e) => e.kind)).toEqual(['zone', 'on']);
    expect(evs[0]).toMatchObject({ sample: A, semis: -6 });
  });

  it('keymaps survive save and load, and bad ones are refused', () => {
    const p = project(map);
    const back = normalizeProject(JSON.parse(JSON.stringify(p)));
    expect(back.tracks[0]!.instrument!.keymap).toEqual(map);
    const bad = JSON.parse(JSON.stringify(p));
    bad.tracks[0].instrument.keymap.zones[0].sample = 'nope';
    expect(checkProject(bad)).toMatch(/keymap/);
  });
});
