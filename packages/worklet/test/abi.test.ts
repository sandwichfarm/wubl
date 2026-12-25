import { expect, it } from 'vitest';
import { RINGS } from '@wubl/engine/mix';

import type { Memory } from '../src/memory.ts';
import { BLOCK, module } from './processor.ts';

const CAPACITY = 1 << 16;
const SLOTS = CAPACITY / BLOCK;

function instance(rate = 48000) {
  const core = new WebAssembly.Instance(module).exports as Memory['core'];
  expect(core.init(rate)).toBe(1);
  const buffer = core.memory.buffer;
  const gains = new Float32Array(buffer, core.area(0), RINGS * 2);
  gains.fill(1);
  core.gains(0, 0, 1, false);
  return {
    core, buffer,
    request: new Float64Array(buffer, core.area(3), 5),
    left: new Float32Array(buffer, core.area(4), core.area(12)),
    events: new Float64Array(buffer, core.area(6)),
    fill(ptr: number, value: number, size = BLOCK) {
      expect(ptr).toBeGreaterThan(0);
      new Float32Array(buffer, ptr, size * 2).fill(value);
    },
  };
}

it('bounds all track, lease, clock and sample addresses before returning a memory offset', () => {
  const { core, left, fill } = instance();
  expect(core.area(444)).toBe(0);
  core.tracks(RINGS + 1);
  core.click(0, -1, true);
  core.quiet(NaN, true);
  core.expect(0, -1);
  expect(core.open(0, RINGS, 10, 0)).toBe(0);
  expect(core.ordinary(0, RINGS, 0, 1)).toBe(0);
  expect(core.ordinary(0, 0, 0.25, 1)).toBe(0);
  expect(core.ordinary(0, 0, 0, 0)).toBe(0);
  expect(core.ordinary(0, 0, 1, BLOCK)).toBe(0);
  expect(core.ordinary(0, 0, CAPACITY, BLOCK)).toBe(0);
  expect(core.open(0, 0, 10, 0)).toBe(1);
  expect(core.open(0, 0, 10, 0)).toBe(1);
  core.close(0, 0, 10, 1);
  fill(core.worker(0, 0, 0, 10), 0.125);
  expect(core.process(-1, BLOCK)).toBe(0);
  expect(core.process(0, 4097)).toBe(0);
  expect(core.process(0, BLOCK)).toBe(1);
  expect(left[0]).toBe(0.125);
});

it('cancels a listening window on invalid fields and aligns a later master request', () => {
  const { core, request, events } = instance();
  for (const [now, id, track, frame, blocks, tail] of [
    [0, 10, -1, 0, 1126, BLOCK], [0, 10, -1, 0, 1, BLOCK + 1],
    [0, 10, -1, 0, 0, BLOCK], [0, 10, -1, 0, 1, 0],
    [0, -1, -1, 0, 1, BLOCK], [0, 10, RINGS, 0, 1, BLOCK],
    [-1, 10, -1, 0, 1, BLOCK], [0, 10, -1, -1, 1, BLOCK],
  ] as const) {
    request.set([10, -1, 0, 1, BLOCK]);
    core.listen(0);
    request.set([id, track, frame, blocks, tail]);
    core.listen(now);
    expect(core.process(0, BLOCK)).toBe(1);
    expect(events[0]! & 4).toBe(0);
  }
  request.set([11, -1, 1, 1, BLOCK]);
  core.listen(0);
  expect(core.process(0, BLOCK * 2)).toBe(2);
  expect(events[core.area(13) + 6]).toBe(BLOCK);
});

it('keeps bounded queues and the same linear memory for all slots, draining generations and click waves', () => {
  const { core, buffer, left } = instance(44100);
  core.click(2048, 0, true);
  for (let i = 0; i < 64; i++) core.click(0, 2048 + i, true);
  core.click(0, 0, true);
  for (let i = 0; i < SLOTS; i++) {
    const frame = i * BLOCK;
    expect(core.open(0, 0, i + 1, frame)).toBe(1);
    core.close(0, 0, i + 1, frame + BLOCK);
    core.gains(1, frame + BLOCK, 0.5, false);
  }
  core.gains(BLOCK + 1, CAPACITY + BLOCK, 0, false);
  core.expect(0, CAPACITY);
  expect(core.open(0, 0, SLOTS + 1, CAPACITY)).toBe(0);
  expect(core.open(BLOCK, 0, SLOTS + 1, CAPACITY)).toBe(1);
  expect(core.process(0, BLOCK)).toBe(1);
  expect(left[1]).toBe(0);
  core.flush();
  for (let t = 0; t < RINGS; t++) {
    for (let i = 0; i < SLOTS; i++) {
      if (!core.ordinary(0, t, i * BLOCK, BLOCK)) throw Error(`Rejected ring ${t} slot ${i}`);
    }
  }
  expect(core.process(0, 4096)).toBe(8);
  expect(core.memory.buffer).toBe(buffer);
});

it('reclaims superseded worker generations and keeps adjacent partial ordinary writes intact', () => {
  const { core, fill, left } = instance();
  expect(core.open(0, 0, 1, 0)).toBe(1);
  fill(core.worker(0, 0, 0, 1), 0.9);
  expect(core.open(0, 0, 2, 0)).toBe(1);
  expect(core.worker(0, 0, 0, 1)).toBe(0);
  fill(core.ordinary(0, 0, 0, 8), 0.25, 8);
  fill(core.ordinary(0, 0, 8, 8), -0.5, 8);
  expect(core.worker(0, 0, 0, 2)).toBe(0);
  core.gains(0, BLOCK, 2, true);
  fill(core.worker(0, 0, BLOCK, 2), 0.25);
  core.process(0, 2 * BLOCK);
  expect([left[0], left[8], left[16], left[BLOCK]]).toEqual([0.25, -0.5, 0, 0.5]);
});
