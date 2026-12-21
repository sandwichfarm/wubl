import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import type { DeviceEvent } from '@wubl/device';
import { definition } from '../src/device.ts';

const B = 512;

/** Render `blocks` after the given first-block events; returns the left channel. */
function play(events: DeviceEvent[], blocks: number, set: Record<string, number> = {}) {
  const h = harness(definition);
  if (Object.keys(set).length) h.core.handle({ type: 'state.set', state: { params: set } });
  const L: number[] = [];
  for (let b = 0; b < blocks; b++) {
    const evs = events.filter((e) => e.t >= b * B && e.t < (b + 1) * B);
    const pcm = h.render(evs);
    for (let i = 0; i < B; i++) L.push(pcm[i * 2]!);
  }
  return L;
}
const peak = (a: number[], from = 0, to = a.length) => { let p = 0; for (let i = from; i < to; i++) p = Math.max(p, Math.abs(a[i]!)); return p; };
const energy = (a: number[], from: number, to: number) => { let s = 0; for (let i = from; i < to; i++) s += a[i]! * a[i]!; return s; };

describe('drums', () => {
  it('passes conformance', () => {
    const r = checkDevice(definition);
    console.log(`drums ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('hello hygiene: 8 voices + MASTER pages, short uppercase names, all params paged', () => {
    expect(definition.voices).toEqual(['KICK', 'SNARE', 'CH', 'OH', 'CLAP', 'RIM', 'TOM', 'PERC']);
    expect(definition.pages.map((p) => p.name)).toEqual([...definition.voices!, 'MASTER']);
    const paged = new Set(definition.pages.flatMap((p) => p.params));
    for (const p of definition.params) { expect(p.name.length).toBeLessThanOrEqual(8); expect(p.name).toBe(p.name.toUpperCase()); expect(paged.has(p.id)).toBe(true); }
    for (const pg of definition.pages) expect(pg.params.length).toBe(4);
  });

  for (let v = 0; v < 8; v++) {
    it(`${definition.voices![v]} (note ${36 + v}) starts on its exact sample and decays to silence`, () => {
      const L = play([{ t: 300, kind: 'on', note: 36 + v, vel: 1 }], 400);
      for (let i = 0; i < 300; i++) expect(L[i]).toBe(0);
      expect(L[300]).not.toBe(0);
      expect(peak(L, 300, 300 + 4800)).toBeGreaterThan(0.05);
      expect(peak(L, L.length - B)).toBe(0);
    });
  }

  it('ignores notes outside 36..43', () => {
    const L = play([{ t: 0, kind: 'on', note: 35, vel: 1 }, { t: 1, kind: 'on', note: 44, vel: 1 }, { t: 2, kind: 'on', note: 60, vel: 1 }], 4);
    expect(peak(L)).toBe(0);
  });

  it('velocity matters for every voice', () => {
    for (let v = 0; v < 8; v++) {
      const soft = peak(play([{ t: 0, kind: 'on', note: 36 + v, vel: 0.3 }], 20));
      const hard = peak(play([{ t: 0, kind: 'on', note: 36 + v, vel: 1 }], 20));
      expect(hard, definition.voices![v]).toBeGreaterThan(soft * 1.5);
    }
  });

  it('CH chokes OH', () => {
    const open = play([{ t: 0, kind: 'on', note: 39, vel: 1 }], 40, { ch_level: 0 });
    const choked = play([{ t: 0, kind: 'on', note: 39, vel: 1 }, { t: 2400, kind: 'on', note: 38, vel: 1 }], 40, { ch_level: 0 });
    // With CH muted, anything after the choke is the OH tail.
    expect(energy(open, 4800, 9600)).toBeGreaterThan(1e-3);
    expect(energy(choked, 4800, 9600)).toBeLessThan(energy(open, 4800, 9600) * 1e-4);
    // No click: the choke fades rather than cuts.
    let jump = 0; for (let i = 2390; i < 2700; i++) jump = Math.max(jump, Math.abs(choked[i + 1]! - choked[i]!));
    expect(jump).toBeLessThan(peak(open, 0, 2400) * 1.5);
  });

  it('kick pitch falls (zero crossings spread out) and DECAY lengthens it', () => {
    const L = play([{ t: 0, kind: 'on', note: 36, vel: 1 }], 40, { drive: 0, kick_drive: 0 });
    const crossings = (from: number, to: number) => { let c = 0; for (let i = from; i < to; i++) if ((L[i]! < 0) !== (L[i + 1]! < 0)) c++; return c; };
    expect(crossings(0, 960)).toBeGreaterThan(crossings(9600, 10560) * 2);
    const short = play([{ t: 0, kind: 'on', note: 36, vel: 1 }], 60, { kick_decay: 120 });
    const long = play([{ t: 0, kind: 'on', note: 36, vel: 1 }], 60, { kick_decay: 1500 });
    expect(energy(long, 9600, 24000)).toBeGreaterThan(energy(short, 9600, 24000) * 100);
  });

  it('WIDTH 0 is mono; default WIDTH places the hats off-centre', () => {
    const run = (set: Record<string, number>) => {
      const h = harness(definition);
      h.core.handle({ type: 'state.set', state: { params: set } });
      const pcm = h.render([{ t: 0, kind: 'on', note: 38, vel: 1 }]);
      let d = 0; for (let i = 0; i < B; i++) d = Math.max(d, Math.abs(pcm[i * 2]! - pcm[i * 2 + 1]!));
      return d;
    };
    expect(run({ width: 0 })).toBe(0);
    expect(run({})).toBeGreaterThan(1e-3);
  });

  it('keeps shared noise, choking and filter tails aligned across extra render boundaries', () => {
    const hits: DeviceEvent[] = [
      { t: 17, kind: 'on', note: 36, vel: 0.88 },
      { t: 17, kind: 'on', note: 39, vel: 0.63 },
      { t: 931, kind: 'on', note: 38, vel: 0.83 },
      { t: 1459, kind: 'on', note: 40, vel: 0.82 },
      { t: 2101, kind: 'param', id: 'kick_drive', value: 81 },
      { t: 30919, kind: 'on', note: 37, vel: 0.7 },
    ];
    const split = hits.slice();
    for (let t = 61; t < 64 * B; t += 127) split.push({ t, kind: 'param', id: 'width', value: 42 });
    split.sort((a, b) => a.t - b.t);
    const patch = { width: 42, kick_decay: 80 };
    const reference = play(hits, 64, patch);
    expect(peak(reference, 30919)).toBeGreaterThan(0.01);
    expect(play(split, 64, patch)).toEqual(reference);
  });

  it('all eight at once at full velocity stay bounded', () => {
    const L = play([0, 1, 2, 3, 4, 5, 6, 7].map((v) => ({ t: 0, kind: 'on' as const, note: 36 + v, vel: 1 })), 10, { drive: 100, level: 100 });
    expect(peak(L)).toBeLessThanOrEqual(1);
  });
});
