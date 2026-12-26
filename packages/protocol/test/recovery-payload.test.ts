import { expect, it, vi } from 'vitest';
import { recoveryCommand, recoveryParameters, recoverySnapshot, recoveryTransitions } from '../src/audio-flow-host.ts';

const limit = 4 << 20;
it('honors intrinsic spans, aliases and independent overlapping views without exposing neighbors', () => {
  const parent = new Uint8Array(4096).fill(99);
  parent.set([11, 22, 33], 456);
  const bytes = parent.subarray(456, 459);
  const adjacent = parent.subarray(457, 460);
  const get = vi.fn(() => parent.buffer);
  Object.defineProperties(bytes, { buffer: { get }, byteLength: { value: 4096 }, byteOffset: { value: 0 } });
  const control = { bytes, adjacent, repeated: bytes, ordinary: undefined };
  const shared = { left: control, right: control };
  const { payload, bytes: charge } = recoverySnapshot(shared, limit);
  const saved = payload as typeof shared;
  expect(get).not.toHaveBeenCalled();
  expect(saved.left).toBe(saved.right);
  expect(saved.left.bytes).toBe(saved.left.repeated);
  expect(saved.left.bytes.buffer).not.toBe(saved.left.adjacent.buffer);
  expect(saved.left.bytes.buffer.byteLength).toBe(3);
  expect(saved.left.adjacent.buffer.byteLength).toBe(3);
  parent.fill(0);
  expect([...saved.left.bytes]).toEqual([11, 22, 33]);
  expect([...saved.left.adjacent]).toEqual([22, 33, 99]);
  expect(recoverySnapshot(shared, charge).bytes).toBe(charge);
  expect(() => recoverySnapshot(shared, charge - 1)).toThrow(/budget/);
});

it('preserves legacy typed fields, full buffers, empty bytes and exact float bits', () => {
  const parent = new Uint32Array([1, 0x80000000, 0x7fc00034, 3]);
  const input = {
    samples:new Float32Array(parent.buffer, 4, 2), bytes:new Uint8Array(),
    short:new Int16Array([1, -2]), patch:parent.buffer,
  };
  const saved = recoverySnapshot(input, limit).payload as typeof input;
  expect(saved.samples).toBeInstanceOf(Float32Array);
  expect([...new Uint32Array(saved.samples.buffer)]).toEqual([0x80000000, 0x7fc00034]);
  expect(saved.short).toEqual(input.short);
  expect(saved.bytes.buffer.byteLength).toBe(0);
  expect(saved.patch).not.toBe(input.patch);
  expect(saved.patch.byteLength).toBe(16);
});

it('refuses unsupported storage, unbounded fields and invalid descriptors', () => {
  const detached = new Uint8Array(2);
  structuredClone(detached.buffer, { transfer:[detached.buffer] });
  const cyclic: unknown[] = [];
  cyclic.push(cyclic);
  const get = vi.fn();
  const accessor = Object.defineProperty({}, 'field', { enumerable:true, get });
  let deep: unknown = 1;
  for (let i=0; i<26; i++) deep = [deep];
  for (const value of [
    detached, new Uint8Array(new SharedArrayBuffer(1)), new DataView(new ArrayBuffer(4)), cyclic,
    deep, accessor, new Array(2), new Array(16385), 'x'.repeat(800), () => 1,
  ]) expect(() => recoverySnapshot(value, 1024)).toThrow();
  expect(get).not.toHaveBeenCalled();
});

it('keeps only the protocol fields of note modifiers and checks them before retaining them', () => {
  const zone = {kind:'zone' as const, note:60, t:2, sample:'s', start:0, frames:512, semis:2, gain:.8};
  const items = [zone, { ...zone, reverse:true }];
  expect(recoveryTransitions(items)).toEqual(items);
  expect(() => recoveryTransitions([{ ...zone, sample:'x'.repeat(257) }])).toThrow();
});

it('counts the longest path through an already visited subtree and retains harmless aliases', () => {
  const links: object[] = [{}];
  for (let i = 1; i < 28; i++) links.push({ next:links[i - 1] });
  const result = recoverySnapshot(links.slice(0, 24), limit).payload as { next?: object }[];
  expect(result[23]!.next).toBe(result[22]);
  expect(() => recoverySnapshot(links.slice(0, 25), limit)).toThrow(/shape/);
  expect(() => recoverySnapshot(links, limit)).toThrow(/shape/);
});

it('refuses inaccessible or changed storage even after initial span inspection', () => {
  const growable: ArrayBuffer = Reflect.construct(ArrayBuffer, [16, { maxByteLength:32 }]);
  for (const data of [growable, new Uint8Array(growable), new Uint8Array(growable, 3, 5), NaN, Infinity]) {
    expect(() => recoverySnapshot({ data }, limit)).toThrow();
  }
  for (const size of [0, 3]) {
    const bytes = new Uint8Array(size);
    const later = new Proxy({}, {
      ownKeys() {
        structuredClone(bytes.buffer, { transfer:[bytes.buffer] });
        return [];
      },
    });
    expect(() => recoverySnapshot({ bytes, later }, limit)).toThrow();
  }
});

it('validates the private control type and bounds primitive parameter changes by identity', () => {
  expect(recoveryCommand(null)).toBeUndefined();
  expect(recoveryCommand({type:'state.set'})).toBe('state.set');
  expect(recoveryCommand({type:'configure'})).toBeUndefined();
  expect(recoveryCommand({type:'sample.load'})).toBeUndefined();
  expect(() => recoveryCommand({})).toThrow(/field/);
  const input = { ['q'.repeat(256)]:1, zero:0 };
  const saved = recoveryParameters(input, 2);
  input.zero = -1;
  expect(saved.get('zero')).toBe(0);
  expect(() => recoveryParameters(input, 1)).toThrow(/params/);
  expect(() => recoveryParameters({ '':1 }, 2)).toThrow(/id/);
  expect(() => recoveryParameters({ quality:NaN }, 2)).toThrow(/value/);
  expect(() => recoveryParameters({ [Symbol('opaque')]:1 }, 2)).toThrow(/id/);
  expect(() => recoveryParameters(new Set(), 2)).toThrow(/params/);
});
