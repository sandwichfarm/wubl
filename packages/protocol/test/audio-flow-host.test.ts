import { expect, it, vi } from 'vitest';
import * as codec from '@sandwichfarm/flow/cbor';
import { isolateRenderForHost } from '@wubl/protocol/host';
import { encodeNativeAudioWork, type Hello } from '../src/index.ts';

const effect = {
  type: 'hello', protocol: '0.6.0', transport: 'flow', name: 'Worker', role: 'effect',
  params: [], pages: [], encodings: ['f32'], sidechain: true,
} as const satisfies Hello;
const live = { type: 'render', t0: 1234, frames: 512, events: [], bpm: 132, playing: true };

function post(job: ReturnType<typeof isolateRenderForHost>) {
  return structuredClone(job.payload, { transfer: job.transfer });
}

it('keeps the normal worker envelope eligible at the session owner, with one scan and one witness there', () => {
  const input = new Float32Array(1024);
  input[1023] = 9;
  const source = { ...live, input };
  const walk = vi.spyOn(codec, 'encodeValue');
  const abs = vi.spyOn(Math, 'abs');
  try {
    const job = isolateRenderForHost(source, true);
    expect(abs).not.toHaveBeenCalled();
    expect(walk).not.toHaveBeenCalled();
    expect(job.transfer).toEqual([input.buffer]);
    expect(job.payload.input!.buffer).toBe(input.buffer);
    const received = post(job);
    expect(input.byteLength).toBe(0);
    const work = encodeNativeAudioWork(received, effect, true, true);
    expect(work.meta).toBe(live.bpm);
    expect(work.moveInput).toBe(true);
    expect(work.retainedBytes).toBe(4096);
    expect(work.bypass!.getFloat32(4092, true)).toBe(9);
    expect(abs).toHaveBeenCalledTimes(1024);
    expect(walk).not.toHaveBeenCalled();
  } finally {
    abs.mockRestore();
    walk.mockRestore();
  }
});

it('avoids generic encoding on closed scalar edits, empty playback and grouped offline work', () => {
  const events = [{ t: 1234, kind: 'off', note: 12 }, { t: 1234, kind: 'on', note: 13, vel: 0.125 }];
  const offline = { ...live, frames: 1536, offline: true, offlineBlockFrames: 512 };
  const walk = vi.spyOn(codec, 'encodeValue');
  try {
    for (const render of [live, { ...live, events }, offline, { ...live, recording: true }]) {
      const job = isolateRenderForHost(render, false);
      expect(job.transfer).toEqual([]);
      expect(post(job)).toEqual(render);
    }
    expect(walk).not.toHaveBeenCalled();
  } finally {
    walk.mockRestore();
  }
});

it('moves only independent exact copies of overlapping pooled slices, retaining the large slab', () => {
  const slab = new Float32Array(1 << 20);
  slab[30] = 8;
  slab[31] = 1;
  slab[32] = 2;
  slab[33] = -0;
  slab[34] = 9;
  const input = slab.subarray(31, 33);
  const sidechain = slab.subarray(32, 34);
  const job = isolateRenderForHost({ ...live, frames: 1, input, sidechain }, true);
  expect(job.transfer.map(buffer => buffer.byteLength)).toEqual([8, 8]);
  const received = post(job);
  expect(received.input).toEqual(Float32Array.of(1, 2));
  expect(received.sidechain).toEqual(Float32Array.of(2, -0));
  expect(received.input!.buffer).not.toBe(received.sidechain!.buffer);
  expect(slab.byteLength).toBe(4 << 20);
  expect(job.transfer.map(buffer => buffer.byteLength)).toEqual([0, 0]);
});

it('retains user-owned full planes and keeps a main/side alias visible in the private worker snapshot', () => {
  const input = new Float32Array(1024).fill(0.5);
  const borrowed = isolateRenderForHost({ ...live, input }, false);
  expect(borrowed.transfer).toEqual([]);
  const both = isolateRenderForHost({ ...live, input, sidechain: input }, true);
  expect(both.transfer).toEqual([]);
  const received = post(both);
  input.fill(3);
  expect(received.input![0]).toBe(0.5);
  expect(received.input!.buffer).toBe(received.sidechain!.buffer);
  expect(received.input!.buffer).not.toBe(input.buffer);
  expect(encodeNativeAudioWork(received, effect, true, true).moveInput).toBe(false);
  const other = new Float32Array(1024);
  const grant = isolateRenderForHost({ ...live, input, sidechain: other }, true);
  expect(grant.transfer).toEqual([input.buffer]);
  post(grant);
  expect(other.byteLength).toBe(4096);
});

it('isolates nested data bytes before the private post and strips references outside the profile', () => {
  const slab = new Uint8Array(1 << 22).fill(55);
  const input = new Float32Array(1024);
  const alias = new Uint8Array(input.buffer, 5, 2);
  const bytes = slab.subarray(456, 459);
  const data = { absent: undefined, fields: [bytes, { alias }] };
  const events = [{ t: 1234, kind: 'data', data }];
  const job = isolateRenderForHost({ ...live, input, events, tap: slab }, true);
  expect(job.transfer).toEqual([]);
  const received = post(job);
  expect(received).not.toHaveProperty('tap');
  const event = received.events[0]!;
  if (event.kind !== 'data') throw new Error('Expected module data');
  const value = event.data as { fields: [Uint8Array, { alias: Uint8Array }] };
  expect(value).not.toHaveProperty('absent');
  expect(value.fields[0].buffer.byteLength).toBe(3);
  expect(value.fields[1].alias.buffer.byteLength).toBe(2);
  expect(value.fields[0]).toEqual(Uint8Array.of(55, 55, 55));
  expect(input.byteLength).toBe(4096);
  const empty = Object.assign([], { scratch: slab });
  const clean = post(isolateRenderForHost({ ...live, events: empty, cache: slab }, true));
  expect(clean).toEqual(live);
  expect(clean.events).not.toHaveProperty('scratch');
});

it('drops malformed optional geometry, defers sample checks and rejects invalid primary storage', () => {
  const main = new Float32Array(1024);
  const bad = main.subarray(4);
  const wrong = isolateRenderForHost({ ...live, input: main, sidechain: bad }, true);
  expect(wrong.transfer).toEqual([]);
  expect(wrong.payload.sidechain).toBeUndefined();
  const sidechain = new Float32Array(1024);
  sidechain[0] = NaN;
  const checked = post(isolateRenderForHost({ ...live, sidechain }, true));
  expect(checked.sidechain![0]).toBeNaN();
  expect(encodeNativeAudioWork(checked, effect).input).toBeUndefined();
  for (const input of [null, bad, new Float32Array(new SharedArrayBuffer(4096)), new Uint32Array(1024)]) {
    expect(() => isolateRenderForHost({ ...live, input }, true)).toThrow('effect input');
  }
  expect(() => isolateRenderForHost({ ...live, t0: Number.MAX_SAFE_INTEGER }, true)).toThrow('interval');
});

it('refuses oversized or malformed data before the original main can detach', () => {
  const input = new Float32Array(1024);
  let deep: object = {};
  for (let i = 0; i < 30; i++) deep = { deep };
  for (const data of [deep, new Uint8Array(65536), new Uint8Array(new SharedArrayBuffer(4)), new Map()]) {
    const events = [{ t: 1234, kind: 'data', data }];
    expect(() => isolateRenderForHost({ ...live, input, events }, true)).toThrow(TypeError);
    expect(input.byteLength).toBe(4096);
  }
});
