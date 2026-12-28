import { expect, it } from 'vitest';
import { decodeNativeAudioResult, decodeNativeAudioWork, encodeNativeAudioWork, exclusiveRenderInput, ownedPcm, type Hello } from '../src/index.ts';

const effect = {
  type: 'hello', protocol: '0.6.0', transport: 'flow', name: 'Effect', role: 'effect',
  params: [], pages: [], encodings: ['f32'], sidechain: true,
} as const satisfies Hello;
const live = { type: 'render', t0: 0, frames: 512, events: [], bpm: 120, playing: true };
const effectInput = { ...live, frames: 1 };

function resizable(length: number): ArrayBuffer {
  return Reflect.construct(ArrayBuffer, [length, { maxByteLength: length * 2 }]);
}

it('carries a borrowed complete main in place until the synchronous post takes a snapshot', () => {
  const pcm = Float32Array.of(1, -0);
  const work = encodeNativeAudioWork({ ...effectInput, input: pcm }, effect);
  expect(work.moveInput).toBe(false);
  expect(work.input!.buffer).toBe(pcm.buffer);
  expect(work.bypass).toBeUndefined();
  const copy = structuredClone(work.input!);
  pcm.fill(0);
  expect(new Float32Array(copy.buffer)).toEqual(Float32Array.of(1, -0));
  expect(pcm.byteLength).toBe(8);
});

it('copies only authorized slab slices before transfer, including two overlapping planes', () => {
  const slab = Float32Array.of(77, 1, -0, 3, 83);
  const input = slab.subarray(1, 3);
  const sidechain = slab.subarray(2, 4);
  const work = encodeNativeAudioWork({ ...effectInput, input, sidechain }, effect, true);
  expect(work.moveInput).toBe(true);
  expect(work.moveAuxiliary).toBe(true);
  expect(work.input!.buffer).not.toBe(work.auxiliary!.buffer);
  expect(new Float32Array(work.input!.buffer)).toEqual(Float32Array.of(1, -0));
  expect(new Float32Array(work.auxiliary!.buffer)).toEqual(Float32Array.of(-0, 3));
  const only = encodeNativeAudioWork({ ...effectInput, sidechain }, effect);
  expect(only.moveInput).toBe(true);
  expect(only.input!.buffer.byteLength).toBe(8);
  structuredClone(work.input, { transfer: [work.input!.buffer, work.auxiliary!.buffer] });
  expect(slab).toEqual(Float32Array.of(77, 1, -0, 3, 83));
});

it('retains the main when a nested event, the optional sidechain or an extension shares its storage', () => {
  const input = new Float32Array(1024);
  const alias = new Uint8Array(input.buffer, 10, 4);
  const events = [{ t: 0, kind: 'data', data: { nested: [{ alias }] } }];
  for (const extra of [
    { events }, { sidechain: input }, { sidechain: input.subarray(3) }, { sidechain: alias },
    { [Symbol('tap')]: input }, { snapshot: input.buffer }, { capture: new DataView(input.buffer) },
  ]) {
    const work = encodeNativeAudioWork({ ...live, input, ...extra }, effect, true, true);
    expect(work.moveInput).toBe(false);
    expect(work.moveAuxiliary).not.toBe(true);
  }
  const both = encodeNativeAudioWork({ ...live, input, sidechain: input }, effect, true);
  expect(both.auxiliary!.buffer).toBe(input.buffer);
  expect(both.moveAuxiliary).toBe(false);
  const hidden = Object.defineProperty({ ...live, input }, 'saved', { value: alias });
  expect(encodeNativeAudioWork(hidden, effect, true, true).moveInput).toBe(false);
  const separate = [{ t: 0, kind: 'data', data: { nested: [alias.slice()] } }];
  expect(encodeNativeAudioWork({ ...live, input, events: separate }, effect, true, true).moveInput).toBe(true);
});

it('does not invoke extension getters while proving a move and withholds grants on opaque or excessive graphs', () => {
  const input = new Float32Array(1024);
  const cyclic: Record<string, unknown> = {};
  cyclic.next = cyclic;
  let called = false;
  const getter = { get sibling() { called = true; input[0] = NaN; return input; } };
  const names = Array(16384).fill(42);
  for (const extra of [cyclic, getter, names, { ...names }, new Map(), () => input]) {
    expect(encodeNativeAudioWork({ ...live, input, extra }, effect, true, true).moveInput).toBe(false);
  }
  expect(called).toBe(false);
  expect(input[0]).toBe(0);
  const extension = Object.defineProperty({ ...live, input }, 'tap', {
    enumerable: true, get() { called = true; input[0] = 9; return input; },
  });
  const result = encodeNativeAudioWork(extension, effect, true, true);
  expect(result.moveInput).toBe(false);
  expect(result.bypass).toBeUndefined();
  expect(called).toBe(false);
});

it('uses intrinsic view geometry even if a local subview conceals its offset or backing', () => {
  const slab = Float32Array.of(101, 2, -1, 303);
  const input = slab.subarray(1, 3);
  const other = new Float32Array(2);
  Object.defineProperties(input, {
    buffer: { value: other.buffer }, byteOffset: { value: 0 }, byteLength: { value: 8 },
  });
  const work = encodeNativeAudioWork({ ...effectInput, input }, effect, true);
  expect(new Float32Array(work.input!.buffer)).toEqual(Float32Array.of(2, -1));
  expect(work.input!.buffer).not.toBe(other.buffer);
  expect(work.input!.buffer).not.toBe(slab.buffer);
  expect(slab.buffer.byteLength).toBe(16);
  const spoof = Object.setPrototypeOf(new Uint16Array(4), Float32Array.prototype);
  expect(() => encodeNativeAudioWork({ ...effectInput, input: spoof }, effect, true)).toThrow('effect input');
});

it('refuses non-finite, detached, shared, resizable and wrong-size main inputs', () => {
  const detached = new Float32Array(2);
  structuredClone(detached, { transfer: [detached.buffer] });
  for (const input of [
    'AAAA', null, detached, new Float32Array(3), new Float32Array(new SharedArrayBuffer(8)), new Float32Array(resizable(8)),
    Float32Array.of(6, Infinity), Float32Array.of(-6, -Infinity), Float32Array.of(NaN, 0),
  ]) expect(() => encodeNativeAudioWork({ ...effectInput, input }, effect, true)).toThrow(TypeError);
});

it('refuses every partial, shared, detached, growable or mislabeled response and the empty detached source', () => {
  const detached = new Uint8Array(8);
  structuredClone(detached, { transfer: [detached.buffer] });
  const block = { start: 0, count: 1, carrier: 'native' as const, meta: { events: [], bpm: 120, playing: true },
    output: new Uint8Array(8), input: detached };
  expect(() => decodeNativeAudioWork(block)).toThrow('backing extent');
  const slab = new Uint8Array(16);
  const part = slab.subarray(4, 12);
  Object.defineProperties(part, { byteOffset: { value: 0 }, buffer: { value: new ArrayBuffer(8) } });
  for (const data of [
    detached, slab.subarray(0, 8), part, new Uint8Array(new SharedArrayBuffer(8)), new Uint8Array(resizable(8)),
    Object.setPrototypeOf(new Uint16Array(4), Uint8Array.prototype),
  ]) expect(() => decodeNativeAudioResult({ id: 2, start: 0, count: 1, data })).toThrow(TypeError);
});

it('checks pre-worker donations without evaluating mutable render fields', () => {
  const input = Float32Array.of(1, -1);
  const base = { type: 'render', t0: 0, frames: 1, input };
  expect(exclusiveRenderInput(base)).toBe(input.buffer);
  expect(exclusiveRenderInput(null)).toBeUndefined();
  for (const change of [
    { type: 'other' }, { t0: undefined }, { t0: -1 }, { t0: Number.MAX_SAFE_INTEGER }, { t0: 0.125 },
    { frames: -1 }, { frames: 2 }, { frames: undefined }, { input: new Uint16Array(4) },
    { input: new Float32Array(4).subarray(1, 3) }, { input: new Float32Array(new SharedArrayBuffer(8)) },
    { input: new Float32Array(resizable(8)) }, { sibling: input.subarray(0, 0) },
  ]) expect(exclusiveRenderInput({ ...base, ...change })).toBeUndefined();
  let called = false;
  const accessor = { ...base, get input() { called = true; return input; } };
  expect(exclusiveRenderInput(accessor)).toBeUndefined();
  expect(called).toBe(false);
});

it('prevents a local getter from replacing itself to create a grant or a false compact request', () => {
  const input = new Float32Array(1024);
  const mutable = { ...live, input };
  Object.defineProperty(mutable, 'input', {
    configurable: true, enumerable: true, get() {
      Object.defineProperty(mutable, 'input', { value: input, enumerable: true });
      return input;
    },
  });
  const primary = encodeNativeAudioWork(mutable, effect, true, true);
  expect(primary.moveInput).toBe(false);
  expect(typeof primary.meta).toBe('object');
  const secondary = { ...live, input };
  Object.defineProperty(secondary, 'sidechain', {
    configurable: true, enumerable: true, get() {
      Reflect.deleteProperty(secondary, 'sidechain');
      return input;
    },
  });
  const both = encodeNativeAudioWork(secondary, effect, true, true);
  expect(both.meta).toMatchObject({ hasInput: true, hasSidechain: true });
  expect(both.moveInput).toBe(false);
  expect(both.moveAuxiliary).toBe(false);
});

it('returns only complete intrinsic Float32 allocations for the independently authorized worker path', () => {
  const pcm = Float32Array.of(0, -0, -3, 0.125);
  const buffer = pcm.buffer;
  const sub = pcm.subarray(1);
  const lie = new ArrayBuffer(sub.byteLength);
  Object.defineProperties(sub, { buffer: { value: lie }, byteOffset: { value: 0 } });
  Object.defineProperties(pcm, { buffer: { value: lie }, byteLength: { value: lie.byteLength } });
  expect(ownedPcm(pcm)).toBe(buffer);
  expect(ownedPcm(sub)).toBeUndefined();
  expect(ownedPcm(new Float32Array(0))).toBeUndefined();
  expect(ownedPcm(new Uint32Array(2))).toBeUndefined();
  expect(ownedPcm(new Float32Array(resizable(16)))).toBeUndefined();
  structuredClone(buffer, { transfer: [buffer] });
  expect(ownedPcm(pcm)).toBeUndefined();
});

it('recognizes shared storage even with a forged ArrayBuffer prototype', () => {
  const view = new Float32Array(new SharedArrayBuffer(8));
  Object.setPrototypeOf(view.buffer, ArrayBuffer.prototype);
  expect(ownedPcm(view)).toBeUndefined();
  expect(() => encodeNativeAudioWork({ ...effectInput, input: view }, effect, true)).toThrow('effect input');
  expect(encodeNativeAudioWork({ ...effectInput, sidechain: view }, effect, true).input).toBeUndefined();
});

it('withholds transfer when an apparent scalar event gains an alias through a descriptor or prototype', () => {
  const input = new Float32Array(1024);
  const event = { kind: 'off', note: 12, t: 1 };
  const getter = { ...event, get note() { return 12; } };
  const inherited = Object.setPrototypeOf([event], Object.create(Array.prototype, { tap: { value: input } }));
  const hidden = Object.defineProperty({ ...event }, 'tap', { value: input });
  const symbol = Object.defineProperty([], Symbol(), { value: input });
  const accessor = Object.defineProperty([event], '0', { get() { return event; } });
  for (const events of [[getter], inherited, [hidden], symbol, accessor]) {
    const work = encodeNativeAudioWork({ ...live, input, events }, effect, true, true);
    expect(work.moveInput).toBe(false);
    expect(typeof work.meta).toBe('object');
  }
});

it('reads every sample through genuine typed array indices despite hostile geometry getters', () => {
  const input = Float32Array.of(-0, 1);
  const fail = () => { throw new Error('shadowed property'); };
  for (const name of ['length', 'byteLength', 'byteOffset', 'buffer']) {
    Object.defineProperty(input, name, { get: fail });
  }
  const work = encodeNativeAudioWork({ ...effectInput, input }, effect, true);
  expect(work.moveInput).toBe(true);
  expect(new Float32Array(work.input!.buffer)).toEqual(Float32Array.of(-0, 1));
  input[1] = Infinity;
  expect(() => encodeNativeAudioWork({ ...effectInput, input }, effect, true)).toThrow('sample value');
  expect(encodeNativeAudioWork({ ...effectInput, sidechain: input }, effect).input).toBeUndefined();
});
