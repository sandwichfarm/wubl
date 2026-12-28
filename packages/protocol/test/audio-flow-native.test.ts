import { expect, it } from 'vitest';
import type { Block as WorkBlock, Result } from '@sandwichfarm/flow/types';
import {
  decodeNativeAudioResult, decodeNativeAudioWork, encodeNativeAudioWork, type Hello,
} from '../src/index.ts';

const instrument = {
  type: 'hello', protocol: '0.6.0', transport: 'flow', name: 'Source', role: 'instrument', params: [], pages: [], encodings: ['f32'],
} as const satisfies Hello;
const effect = { ...instrument, role: 'effect' } as const;
const stereo = { ...effect, sidechain: true } as const;
const live = { type: 'render', t0: 48000, frames: 512, events: [], bpm: 121.375, playing: true };
const short = { ...live, frames: 2 };
type Native = ReturnType<typeof encodeNativeAudioWork>;

function frame(work: Native): WorkBlock {
  const { start, count, input, meta, auxiliary } = work;
  return { start, count, carrier: 'native', input: input ?? new Uint8Array(0), meta, auxiliary, output: new Uint8Array(work.outputBytes) };
}

function post(work: Native): WorkBlock {
  const transfer: ArrayBuffer[] = [];
  if (work.moveInput && work.input?.buffer instanceof ArrayBuffer) transfer.push(work.input.buffer);
  if (work.moveAuxiliary && work.auxiliary?.buffer instanceof ArrayBuffer) transfer.push(work.auxiliary.buffer);
  return structuredClone(frame(work), { transfer });
}

function answer(pcm: Float32Array): Result {
  return { id: 1, start: short.t0, count: short.frames, data: new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength) };
}

it('opts in to a scalar tempo only for the closed playing shape, with or without a main plane', () => {
  const regular = encodeNativeAudioWork(live, instrument);
  expect(regular.meta).toStrictEqual({ events: [], bpm: live.bpm, playing: true });
  for (const scalar of [false, true]) {
    const source = encodeNativeAudioWork(live, instrument, false, scalar);
    expect(source.meta).toEqual(scalar ? live.bpm : regular.meta);
    expect(source.input).toBeUndefined();
    const block = frame(source);
    const { destination, ...render } = decodeNativeAudioWork(block);
    expect(render).toEqual(live);
    expect(destination.buffer).toBe(block.output.buffer);
    expect(destination).toEqual(new Float32Array(1024));
    const input = Float32Array.from(destination, (_, i) => i % 2 ? -0 : 2 ** -149);
    const work = encodeNativeAudioWork({ ...live, input }, effect, true, scalar);
    expect(work.meta).toEqual(scalar ? live.bpm : { events: [], bpm: live.bpm, playing: true, hasInput: true });
    expect(work.input!.buffer).toBe(input.buffer);
    expect(work.bypass).toBeUndefined();
    expect(work.retainedBytes).toBeUndefined();
    const transferred = post(work);
    expect(input.byteLength).toBe(0);
    const guest = decodeNativeAudioWork(transferred);
    expect(guest.input!.buffer).toBe(transferred.input.buffer);
    expect(guest.destination.buffer).toBe(transferred.output.buffer);
    guest.destination.set(guest.input!);
    const data = structuredClone(transferred.output, { transfer: [transferred.output.buffer] });
    expect(guest.destination.byteLength).toBe(0);
    const result = decodeNativeAudioResult({ id: 1, data, start: work.start, count: work.count });
    expect(result.pcm.buffer).toBe(data.buffer);
    expect(result.pcm[0]).toBe(2 ** -149);
    expect(result.pcm[1]).toBe(-0);
  }
});

it('keeps the complete admitted profile on edits, non-live flags, sidechains and unrecognized fields', () => {
  const t = live.t0;
  const events = [{ t, kind: 'off', note: 12 }, { t, kind: 'on', note: 13, vel: 0.125 }];
  for (const change of [
    { recording: true }, { events }, { offline: true }, { frames: 128 }, { playing: false },
    { extra: 'view' }, { [Symbol()]: 0 }, { sidechain: new Float32Array(1024) },
  ]) {
    const work = encodeNativeAudioWork({ ...live, ...change }, stereo, true, true);
    expect(typeof work.meta).toBe('object');
    expect(decodeNativeAudioWork(frame(work)).events).toEqual(change.events ?? []);
  }
  const hidden = Object.defineProperty({ ...live }, 'bpm', { enumerable: false, value: 120 });
  expect(typeof encodeNativeAudioWork(hidden, instrument, false, true).meta).toBe('object');
  const span = { ...live, frames: 4096, offline: true, offlineBlockFrames: 512 };
  const declared = { ...effect, offlineSpans: true } as const;
  const work = encodeNativeAudioWork(span, declared, false, true);
  expect(decodeNativeAudioWork(frame(work))).toMatchObject(span);
  expect(() => encodeNativeAudioWork(span, effect, false, true)).toThrow('undeclared offline');
  expect(() => encodeNativeAudioWork({ ...span, events }, declared, false, true)).toThrow('offline span');
});

it('refuses malformed scalar clocks, unexpected storage, role and event violations before handoff', () => {
  const input = new Float32Array(1024);
  const source = { ...live, input };
  expect(() => encodeNativeAudioWork(null, effect, true, true)).toThrow('render');
  const request = frame(encodeNativeAudioWork(source, effect, true, true));
  for (const bpm of [-1, 0, 2 ** 53, Infinity, NaN]) {
    expect(() => encodeNativeAudioWork({ ...source, bpm }, effect, true, true)).toThrow('clock');
    expect(() => decodeNativeAudioWork({ ...request, meta: bpm })).toThrow('clock');
  }
  for (const change of [
    { t0: -1 }, { playing: 1 }, { recording: false }, { offline: false }, { frames: 0 }, { events: 0 },
    { events: [{ kind: 'panic', t: live.t0 + 1 }, { kind: 'panic', t: live.t0 }] },
  ]) expect(() => encodeNativeAudioWork({ ...source, ...change }, effect, true, true)).toThrow();
  for (const change of [
    { start: -1 }, { count: 511 }, { input: request.output }, { input: new Uint8Array(1) },
    { auxiliary: new Uint8Array(4096) }, { carrier: undefined }, { meta: false },
  ]) expect(() => decodeNativeAudioWork({ ...request, ...change })).toThrow();
  expect(() => encodeNativeAudioWork(source, instrument, true, true)).toThrow('instrument input');
  expect(() => encodeNativeAudioWork({ ...live, sidechain: input }, effect, true, true)).toThrow('undeclared sidechain');
  expect(input.byteLength).toBe(4096);
});

it('exposes independent direct main and sidechain views, including a borrowed sidechain alone', () => {
  const input = Float32Array.of(3, -4, 4, 0);
  const sidechain = Float32Array.of(-4, 2, 1, 4);
  const both = encodeNativeAudioWork({ ...short, input, sidechain }, stereo, true);
  expect(both.input!.buffer).toBe(input.buffer);
  expect(both.auxiliary!.buffer).toBe(sidechain.buffer);
  expect(both.moveInput).toBe(true);
  expect(both.moveAuxiliary).toBe(false);
  const guest = post(both);
  const only = encodeNativeAudioWork({ ...short, sidechain }, { ...instrument, sidechain: true }, true);
  expect(only.input!.buffer).toBe(sidechain.buffer);
  expect(only.moveInput).toBe(false);
  expect(only.auxiliary).toBeUndefined();
  const borrowed = post(only);
  sidechain.fill(0);
  expect(input.byteLength).toBe(0);
  const render = decodeNativeAudioWork(guest);
  expect(render.sidechain!.buffer).toBe(guest.auxiliary!.buffer);
  expect(render.input!.buffer).toBe(guest.input.buffer);
  expect(render.sidechain).toEqual(Float32Array.of(-4, 2, 1, 4));
  const result = decodeNativeAudioWork(borrowed);
  expect(result.sidechain!.buffer).toBe(borrowed.input.buffer);
  expect(result.sidechain).toEqual(render.sidechain);
  expect(result.input).toBeUndefined();
  for (const change of [
    { auxiliary: undefined }, { auxiliary: guest.output }, { auxiliary: guest.input },
    { auxiliary: guest.auxiliary!.subarray(1) }, { input: guest.output }, { output: guest.output.subarray(1) },
  ]) expect(() => decodeNativeAudioWork({ ...guest, ...change })).toThrow();
  expect(() => decodeNativeAudioWork({ ...borrowed, auxiliary: guest.auxiliary })).toThrow('auxiliary');
});

it('treats a malformed optional sidechain as silence without relaxing incoming framing', () => {
  for (const sidechain of [
    null, 'AAAA', Float32Array.of(0, 1), new Float32Array(new SharedArrayBuffer(16)),
    ...[4.0001, -4.0001, Infinity, NaN].map(x => Float32Array.of(0, 1, 2, x)),
  ]) {
    const source = encodeNativeAudioWork({ ...short, sidechain }, instrument);
    expect(source.input).toBeUndefined();
    expect(decodeNativeAudioWork(frame(source)).sidechain).toBeUndefined();
    expect(() => decodeNativeAudioWork({ ...frame(source), input: new Uint8Array(16) })).toThrow('byte span');
  }
});

it('keeps exact evidence for the complete hot main, independent of sidechain and later caller mutation', () => {
  const input = Float32Array.of(4.000001, -4.000001, -7, 0);
  const original = input.slice();
  const sidechain = Float32Array.of(1, 2, 3, 4);
  const work = encodeNativeAudioWork({ ...short, input, sidechain }, stereo);
  expect(work.retainedBytes).toBe(16);
  expect(work.moveInput).toBe(false);
  expect(work.bypass!.buffer).not.toBe(work.input!.buffer);
  expect(new Float32Array(work.bypass!.buffer)).toEqual(original);
  const clock = post(work);
  input.fill(9);
  expect(decodeNativeAudioWork(clock).input).toEqual(original);
  original[1] = 4;
  original[3] = -4;
  const reply = answer(original);
  expect(decodeNativeAudioResult(reply, work.bypass).pcm.buffer).toBe(original.buffer);
  expect(() => decodeNativeAudioResult(reply)).toThrow('sample value');
  expect(() => decodeNativeAudioResult(reply, new DataView(original.buffer))).toThrow('witness');
  expect(() => decodeNativeAudioResult(reply, new DataView(new ArrayBuffer(4)))).toThrow('witness');
  for (const bad of [9, -7, -original[0]!, 4.1, Infinity, -Infinity, NaN]) {
    const changed = original.slice();
    changed[0] = bad;
    expect(() => decodeNativeAudioResult(answer(changed), work.bypass)).toThrow('sample value');
  }
  const shifted = Float32Array.of(4, original[0]!, -7, 0);
  expect(() => decodeNativeAudioResult(answer(shifted), work.bypass)).toThrow('sample value');
});

it('checks every bit of a hot bus even after the guest owns its input, including a dense bypass', () => {
  const input = Float32Array.from({ length: 1024 }, (_, i) => i % 2 ? -8 : 9);
  const work = encodeNativeAudioWork({ ...live, input }, effect, true, true);
  const guest = post(work);
  expect(input.byteLength).toBe(0);
  expect(work.retainedBytes).toBe(4096);
  guest.output.set(guest.input);
  const reply = { id: 1, start: live.t0, count: live.frames, data: guest.output };
  expect(decodeNativeAudioResult(reply, work.bypass).pcm[1023]).toBe(-8);
  new Float32Array(guest.output.buffer)[1023] = 9;
  expect(() => decodeNativeAudioResult(reply, work.bypass)).toThrow('sample value');
});

it('uses the trusted execution duration, retaining an actual zero and validating any guest value', () => {
  const ok = answer(Float32Array.of(1, -1, 4, -4));
  expect(decodeNativeAudioResult(ok)).not.toHaveProperty('ms');
  const reported = { ...ok, meta: { ms: 1.25 } };
  expect(decodeNativeAudioResult(reported).ms).toBe(1.25);
  expect(decodeNativeAudioResult({ ...reported, elapsedMs: 0 }).ms).toBe(0);
  expect(decodeNativeAudioResult({ ...ok, elapsedMs: 0.25 }).ms).toBe(0.25);
  for (const change of [
    { meta: null }, { meta: { ms: -1 }, elapsedMs: 2 }, { elapsedMs: -1 }, { elapsedMs: NaN }, { elapsedMs: Infinity },
  ]) expect(() => decodeNativeAudioResult({ ...ok, ...change })).toThrow();
});

it('validates every scalar edit in the original order before granting ownership', () => {
  const input = new Float32Array(1024);
  const t = live.t0;
  for (const event of [null, { kind: 'off', t, note: 128 }, { kind: 'on', t, note: 1, vel: NaN },
    { kind: 'param', t, id: '', value: 1 }, { kind: 'param', t, id: 'gain', value: Infinity },
    { kind: 'panic', t: t + 512 }, { kind: 'on', t, note: input, vel: 1 }, { kind: 'on', t, note: 12 }]) {
    expect(() => encodeNativeAudioWork({ ...live, input, events: [event] }, effect, true, true)).toThrow('timed event');
  }
  expect(input.byteLength).toBe(4096);
});

it('validates in place at every binary32 boundary, preserving the original words through transfer', () => {
  const values = Uint32Array.of(
    0, 0x80000000, 1, 0x80000001, 0x007fffff, 0x807fffff, // signed zeros and subnormal extrema
    0x3dcccccd, 0xbdcccccd, 0x407fffff, 0xc07fffff, 0x40800000, 0xc0800000, // ±0.1 and ±4 with neighbors
    0x40800001, 0xc0800001, 0x40833333, 0xc0833333, 0x7f7fffff, 0xff7fffff, // nextafter(±4), ±4.1 and max finite
  );
  const input = new Float32Array(values.buffer);
  const expected = values.slice();
  const frames = values.length / 2;
  const work = encodeNativeAudioWork({ ...live, frames, input }, effect, true, true);
  expect(work.retainedBytes).toBe(values.byteLength);
  const guest = post(work);
  expect(values.byteLength).toBe(0);
  guest.output.set(guest.input);
  const reply = { id: 1, start: guest.start, count: guest.count, data: guest.output };
  expect(new Uint32Array(decodeNativeAudioResult(reply, work.bypass).pcm.buffer)).toEqual(expected);
  const actual = new Uint32Array(reply.data.buffer);
  for (let i = 12; i < expected.length; i++) {
    actual[i] = expected[i]! + (i < 16 ? 1 : -1);
    expect(() => decodeNativeAudioResult(reply, work.bypass)).toThrow('sample value');
    actual[i] = expected[i]!;
  }
  expect(actual).toEqual(expected);
  const bounded = expected.slice(0, 12);
  const ordinary = encodeNativeAudioWork({ ...live, frames: 6, input: new Float32Array(bounded.buffer) }, effect);
  expect(ordinary.bypass).toBeUndefined();
  expect(decodeNativeAudioResult({ ...reply, count: 6, data: ordinary.input! }).pcm.buffer).toBe(bounded.buffer);
});

it('rejects both infinities and signed quiet or signaling NaNs even with identical witness words', () => {
  for (const word of [0x7f800000, 0xff800000, 0x7fc00000, 0xffc00001, 0x7f800001, 0xff800001]) {
    const bits = Uint32Array.of(0, 0, 0, word);
    const input = new Float32Array(bits.buffer);
    const witness = new DataView(bits.slice().buffer);
    expect(() => encodeNativeAudioWork({ ...short, input }, effect, true)).toThrow('sample value');
    expect(encodeNativeAudioWork({ ...short, sidechain: input }, stereo).input).toBeUndefined();
    expect(() => decodeNativeAudioResult(answer(input), witness)).toThrow('sample value');
    expect(bits[3]).toBe(word);
  }
});
