import { describe, expect, it } from 'vitest';
import { checkDevice, harness } from '@wubl/device/conformance';
import type { DeviceEvent } from '@wubl/device';
import { definition } from '../src/device.ts';

const B = 512;
const ID = `sha256:${'1'.repeat(64)}`;
/** A ramp sample: frame i holds i / n, so reads can be checked exactly. */
const ramp = (n: number) => Float32Array.from({ length: n * 2 }, (_, i) => (i >> 1) / n);
const zone = (t: number, note: number, extra: Partial<{ start: number; frames: number; semis: number; gain: number; reverse: boolean }> = {}): DeviceEvent =>
  ({ t, kind: 'zone', note, sample: ID, start: 0, frames: 4096, semis: 0, gain: 1, ...extra });

function run(events: DeviceEvent[], blocks: number, set: Record<string, number> = {}) {
  const h = harness(definition);
  h.send({ type: 'sample.load', id: ID, frames: 4096, pcm: ramp(4096) });
  if (Object.keys(set).length) h.send({ type: 'state.set', state: { params: set } });
  const L: number[] = [];
  for (let b = 0; b < blocks; b++) {
    const pcm = h.render(events.filter((e) => e.t >= b * B && e.t < (b + 1) * B));
    for (let i = 0; i < B; i++) L.push(pcm[i * 2]!);
  }
  return { L, h };
}

describe('sampler', () => {
  it('passes conformance', () => {
    const r = checkDevice(definition);
    console.log(`sampler ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('declares samples (protocol 0.4)', () => {
    expect(harness(definition).out[0]).toMatchObject({ type: 'hello', samples: true });
  });

  it('plays the zone it was given, from its start frame, at the root pitch', () => {
    const { L } = run([zone(100, 60, { start: 1000, frames: 2000 }), { t: 100, kind: 'on', note: 60, vel: 1 }], 4);
    // After the attack the output follows the ramp from frame 1000.
    expect(L[110]).toBeCloseTo((1000 + 10) / 4096, 3);
    expect(L[99]).toBe(0);
  });

  it('transposes by semis (an octave up reads twice as fast)', () => {
    const { L } = run([zone(0, 60, { semis: 12 }), { t: 0, kind: 'on', note: 60, vel: 1 }], 2);
    expect(L[200]).toBeCloseTo(400 / 4096, 3);
  });

  it('reverse reads backwards from the end of the zone', () => {
    const { L } = run([zone(0, 60, { start: 0, frames: 1000, reverse: true }), { t: 0, kind: 'on', note: 60, vel: 1 }], 2);
    expect(L[10]).toBeCloseTo((999 - 10) / 4096, 3);
  });

  it('stops at the end of the zone', () => {
    const { L } = run([zone(0, 60, { frames: 300 }), { t: 0, kind: 'on', note: 60, vel: 1 }], 2);
    expect(L.slice(400, 1024).every((v) => v === 0)).toBe(true);
  });

  it('choke cuts the previous slice; gate releases on note-off', () => {
    const ev: DeviceEvent[] = [
      zone(0, 36, { start: 0, frames: 4000 }), { t: 0, kind: 'on', note: 36, vel: 1 },
      zone(512, 37, { start: 2000, frames: 2000 }), { t: 512, kind: 'on', note: 37, vel: 1 },
    ];
    const { L } = run(ev, 6, { release: 2 });
    // By 600 only slice 37 sounds: the ramp value of frame 2000 + 88, not the sum with slice 36.
    expect(L[600]).toBeCloseTo((2000 + 88) / 4096, 2);
  });

  it('a keyboard note without a zone replays the last zone, transposed', () => {
    const ev: DeviceEvent[] = [zone(0, 60, { frames: 600 }), { t: 0, kind: 'on', note: 60, vel: 1 }, { t: 1024, kind: 'on', note: 72, vel: 1 }];
    const { L } = run(ev, 4);
    expect(L[1024 + 100]).toBeCloseTo(200 / 4096, 3);
  });

  it('is deterministic with samples', () => {
    const ev: DeviceEvent[] = [zone(3, 60), { t: 3, kind: 'on', note: 60, vel: 0.7 }, { t: 900, kind: 'off', note: 60 }];
    expect(run(ev, 6, { filter: 800, drive: 40 }).L).toEqual(run(ev, 6, { filter: 800, drive: 40 }).L);
  });
});
