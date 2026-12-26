import { expect, it } from 'vitest';
import { Op, type Block as WorkBlock } from '@sandwichfarm/flow/types';
import { decodeRecord, encodeRecord } from '@sandwichfarm/flow/wire';
import { decodeValue, encodeValue } from '@sandwichfarm/flow/cbor';
import { decodeAudioResult, decodeAudioWork, encodeAudioWork, writeAudioResult } from '../src/index.ts';

const render = { type: 'render', t0: 48000, frames: 512, events: [], bpm: 120, playing: true };
const block = { type: 'block', t0: 48000, frames: 512, pcm: new Float32Array(1024) } as const;

function request(source: unknown): WorkBlock {
  const { start, count, input, outputBytes, meta } = encodeAudioWork(source);
  const buffer = encodeRecord({ op: Op.Work, generation: 1, id: 2, start, count, data: input, meta: { outputBytes, value: meta } });
  const result = decodeRecord(buffer);
  const value = result.meta;
  if (!value || typeof value !== 'object' || !('value' in value)) throw new Error('Work lost its metadata');
  return { start, count, input: result.data ?? new Uint8Array(0), output: new Uint8Array(outputBytes), meta: value.value };
}

it('keeps stable same-tick order, timing, note, zone, gain and arbitrary authorized data on the wire', () => {
  const t = 48064;
  const events = [
    { t, kind: 'panic' },
    { t, kind: 'off', note: 49 },
    { t, kind: 'param', id: 'gain', value: 0.125 },
    { t, kind: 'param', id: 'gain', value: Math.PI / 2 },
    { t, kind: 'fx', note: 50, id: 'accent', value: 1 },
    { t, kind: 'zone', note: 50, sample: 'kick', start: 5, frames: 10, semis: -1.25, gain: 0.875, reverse: false },
    { t, kind: 'on', note: 50, vel: 0.8 },
    { t: 48511, kind: 'data', data: { seed: 125, bytes: Uint8Array.of(0, 254), absent: undefined } },
  ];
  const message = { ...render, events, recording: true };
  const incoming = request(message);
  expect(incoming.input.byteLength).toBe(0);
  expect(incoming.output.byteLength).toBe(4096);
  expect(decodeAudioWork(incoming)).toEqual(message);
  expect(decodeAudioWork(incoming).events[7]).not.toHaveProperty('data.absent');
  expect(events[7]!.data).toHaveProperty('absent');
});

it('packs two overlapping source views in interleaved stereo little-endian order and owns the copies', () => {
  const storage = Float32Array.of(100, 1, -0, -0.5, 4, -4, 0.25, 100);
  const input = storage.subarray(1, 5);
  const sidechain = storage.subarray(3, 7);
  const work = encodeAudioWork({ ...render, frames: 2, input, sidechain });
  expect(work.meta).toStrictEqual({ events: [], playing: true, bpm: 120, hasInput: true, hasSidechain: true });
  expect([...work.input]).toEqual([
    0, 0, 128, 63, 0, 0, 0, 128, 0, 0, 0, 191, 0, 0, 128, 64,
    0, 0, 0, 191, 0, 0, 128, 64, 0, 0, 128, 192, 0, 0, 128, 62,
  ]);
  const padded = new Uint8Array(34).fill(255);
  padded.set(work.input, 1);
  const parsed = decodeAudioWork({ ...work, input: padded.subarray(1, 33), output: new Uint8Array(16) });
  expect(parsed.input).toStrictEqual(input);
  expect(parsed.sidechain).toStrictEqual(sidechain);
  parsed.input![2] = 2;
  expect(parsed.sidechain![0]).toBe(-0.5);
  expect(input[2]).toBe(-0.5);
  expect(padded[0]).toBe(255);
});

it('treats a malformed optional sidechain as silence without relaxing record framing', () => {
  const sidechain = Float32Array.of(-1, 1);
  const source = { ...render, frames: 1, sidechain };
  const valid = request(source);
  expect(decodeAudioWork(valid).sidechain).toEqual(sidechain);
  new DataView(valid.input.buffer, valid.input.byteOffset).setFloat32(0, Number.NaN, true);
  expect(decodeAudioWork(valid).sidechain).toBeUndefined();
  for (const bad of [null, 'AA==', new Float32Array(1), Float32Array.of(1, Infinity), Float32Array.of(-5, 1)]) {
    const work = encodeAudioWork({ ...source, sidechain: bad });
    expect(work.input.length).toBe(0);
    expect(work.meta).not.toHaveProperty('hasSidechain');
  }
  expect(() => decodeAudioWork({ ...valid, input: valid.input.subarray(1) })).toThrow('byte span');
  expect(() => decodeAudioWork({ ...valid, input: new Uint8Array(9) })).toThrow('byte span');
  expect(() => decodeAudioWork({ ...valid, output: new Uint8Array(9) })).toThrow('byte span');
});

it('carries the offline call size only on valid groups of two through eight blocks', () => {
  for (let blocks = 2; blocks <= 8; blocks++) {
    const frames = 512 * blocks;
    const source = { ...render, frames, offline: true, offlineBlockFrames: 512, input: new Float32Array(frames * 2) };
    expect(decodeAudioWork(request(source))).toEqual(source);
  }
  const span = { ...render, frames: 1024, offline: true, offlineBlockFrames: 512 };
  for (const patch of [
    { frames: 0 }, { frames: 512 }, { frames: 1025 }, { frames: 4608 }, { offlineBlockFrames: 7 }, { offline: undefined },
    { recording: true }, { events: [{ kind: 'panic', t: 48001 }] }, { sidechain: new Float32Array(2048) },
  ]) expect(() => encodeAudioWork({ ...span, ...patch })).toThrow();
});

it('rejects invalid intervals, non-numeric fields and unsorted or out-of-range events', () => {
  for (const patch of [
    { t0: -1 }, { t0: 2.5 }, { t0: '0' }, { t0: Number.MAX_SAFE_INTEGER }, { frames: 8193 }, { bpm: 0 },
    { playing: 1 }, { offline: false }, { recording: 1 }, { events: null }, { type: 'wrong' },
  ]) expect(() => encodeAudioWork({ ...render, ...patch })).toThrow(TypeError);
  const t = render.t0;
  for (const event of [
    null, { t, kind: 'unknown' }, { t: t - 1, kind: 'panic' }, { t: t + 512, kind: 'panic' }, { t: t + 0.5, kind: 'panic' },
    { t, kind: 'off', note: 128 }, { t, kind: 'fx', id: '', note: 0, value: 1 }, { t, kind: 'param', id: 'gain', value: NaN },
    { t, kind: 'data' }, { t, kind: 'zone', note: 60, sample: 'a', start: 0, frames: 1, gain: Infinity, semis: 0 },
  ]) expect(() => encodeAudioWork({ ...render, events: [event] })).toThrow('timed event');
  expect(() => encodeAudioWork({ ...render, events: [{ t: t + 1, kind: 'panic' }, { t, kind: 'panic' }] })).toThrow('timed event');
  const work = request(render);
  for (const meta of [null, { hasInput: 0 }, { hasSidechain: false }, { bpm: 0 }]) {
    expect(() => decodeAudioWork({ ...work, meta })).toThrow(TypeError);
  }
  const data = { kind: 'data', t, data: new Float32Array([0.5]) };
  expect(() => request({ ...render, events: [data] })).toThrow();
});

it('preserves finite summed bus inputs including the master compressor regression', () => {
  const input = Float32Array.of(4.227916240692139, -4.756643772125244, 4, -4, -0, 3.4028234663852886e38);
  const source = { ...render, frames: 3, input };
  const work = request(source);
  expect(decodeAudioWork(work)).toStrictEqual(source);
  expect(new DataView(work.input.buffer, work.input.byteOffset).getUint32(0, true)).toBe(0x40874b17);
});

it('permits a hot frame only when an effect returns its exact input at that channel and offset', () => {
  const input = Float32Array.of(5, -6, -7, 0);
  const source = { ...render, frames: 2, input, sidechain: Float32Array.of(1, 0, 1, 0) };
  const { bypass } = encodeAudioWork(source);
  const work = request(source);
  const pcm = Float32Array.of(5, 0.3, -7, 4);
  const output = { ...block, frames: 2, pcm };
  writeAudioResult(work, output);
  const reply = { id: 1, start: work.start, count: 2, data: work.output };
  expect(decodeAudioResult(reply, bypass)).toStrictEqual(output);
  expect(() => decodeAudioResult(reply)).toThrow('sample value');
  for (const bad of [5.01, -5, -6, -7, -Infinity, Infinity, NaN]) {
    expect(() => writeAudioResult(work, { ...output, pcm: Float32Array.of(bad, 0, 0, 0) })).toThrow('sample value');
    new DataView(work.output.buffer).setFloat32(0, bad, true);
    expect(() => decodeAudioResult(reply, bypass)).toThrow('sample value');
  }
  expect(encodeAudioWork({ ...source, input: Float32Array.of(-4, 4, 0, 0) }).bypass).toBeUndefined();
});

it('rejects shared, malformed and non-finite effect inputs without precision fallback', () => {
  const source = { ...render, frames: 1 };
  for (const input of ['AA==', new Float32Array(1), new Float32Array(new SharedArrayBuffer(8)), Float32Array.of(0, NaN), Float32Array.of(Infinity, 0), Float32Array.of(0, -Infinity)]) {
    expect(() => encodeAudioWork({ ...source, input })).toThrow(TypeError);
  }
  const work = request({ ...source, input: new Float32Array(2) });
  const writer = new DataView(work.input.buffer, work.input.byteOffset);
  for (const value of [Infinity, NaN, -Infinity]) {
    writer.setFloat32(4, value, true);
    expect(() => decodeAudioWork(work)).toThrow('sample value');
  }
});

it('returns exactly 4,128 bytes for a 512-frame answer and rejects a cut or non-finite reply', () => {
  const work = request(render);
  const pcm = new Float32Array(1024);
  pcm.set([1, -0.5, 2 ** -149, -0], 128);
  const meta = writeAudioResult(work, { ...block, pcm });
  expect(meta).toBeUndefined();
  const result = { id: 2, start: work.start, count: work.count, meta, data: work.output };
  const raw = encodeRecord({ op: Op.Result, generation: 2, ...result });
  expect(raw.byteLength).toBe(4128);
  expect(() => decodeRecord(raw.slice(0, -1))).toThrow();
  const reply = decodeAudioResult({ ...result, data: decodeRecord(raw).data! });
  expect(reply.pcm).toStrictEqual(pcm);
  expect(reply.pcm.byteLength).toBe(reply.pcm.buffer.byteLength);
  new Uint8Array(raw).fill(0);
  expect(reply.pcm[128]).toBe(1);
  expect(() => decodeAudioResult({ ...result, data: result.data.subarray(1) })).toThrow('byte span');
  for (const bad of [NaN, Infinity, -Infinity, 4.01]) {
    new DataView(result.data.buffer).setFloat32(0, bad, true);
    expect(() => decodeAudioResult(result)).toThrow('sample value');
  }
});

it('writes only the borrowed span and validates the reply before exposing it', () => {
  const padded = new Uint8Array(4098).fill(255);
  const work = { ...request(render), output: padded.subarray(1, 4097) };
  const meta = writeAudioResult(work, { ...block, ms: 0.125 });
  expect([padded[0], padded[4097]]).toEqual([255, 255]);
  const result = { start: work.start, count: work.count, data: work.output, id: 1 };
  expect(decodeAudioResult({ ...result, meta: decodeValue(encodeValue(meta)) })).toEqual({ ...block, ms: 0.125 });
  for (const patch of [{ t0: 0 }, { frames: 256 }, { pcm: 'AA==' }, { ms: -1 }, { pcm: new Float32Array(1024).fill(NaN) }]) {
    expect(() => writeAudioResult(work, { ...block, ...patch })).toThrow(TypeError);
  }
  for (const extra of [true, { ms: -2 }, { ms: NaN }]) {
    expect(() => decodeAudioResult({ ...result, meta: extra })).toThrow(TypeError);
  }
});
