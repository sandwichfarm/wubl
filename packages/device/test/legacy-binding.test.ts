import { expect, it, vi } from 'vitest';
import type { DeferredCallbacks, DeferredGuest } from '@sandwichfarm/flow/deferred';
import {
  AUDIO_PROFILE, encodeNativeAudioWork, encodePcm, encodeShellControl, SurfaceStateReceiver, WUBL_FLOW,
  type Hello,
} from '@wubl/protocol';
import type { FlowHandle, FlowPull } from '@wubl/sdk';
import { LegacyBinding } from '../src/legacy-binding.ts';

const description = { profile: AUDIO_PROFILE, name: 'Historical', role: 'effect' } as const;
const offer = { profile: AUDIO_PROFILE, rate: 48000, capacity: 1, minor: 0, maxBytes: 512 * 1024, carrier: 'native' } as const;
const hello = {
  ...description, type: 'hello', protocol: '0.6.0', encodings: ['f32'], sidechain: true, reports: true, params: [], pages: [],
} as const satisfies Hello;
const input = Float32Array.of(0.25, -0.5, 0, 0.125);
const sidechain = Float32Array.of(-0.25, 0.75, -0, 0.625);
const render = { type: 'render', t0: 12, frames: 2, bpm: 107, playing: true, events: [], input, sidechain };
const response = { type: 'block', t0: 12, frames: 2, pcm: input };
const report = { type: 'report', t0: 12, frames: 2, entries: [] };

async function setup() {
  const define = vi.fn<DeferredGuest['define']>(), signal = vi.fn<DeferredGuest['signal']>(() => true);
  const close = vi.fn();
  const binding = new LegacyBinding({ define, signal, close });
  const api = binding.facade();
  const listener = vi.fn();
  api.inc.channel.onOpened(listener).close();
  let handle!: FlowHandle;
  api.flow.onOpened(value => { handle = value; });
  api.inc.channel.onOpened(listener);
  await Promise.resolve();
  expect(listener).not.toHaveBeenCalled();
  expect(Object.isFrozen(handle)).toBe(true);
  expect(handle).toMatchObject(WUBL_FLOW);
  return { binding, api, handle, define, signal, close };
}

function submit(callbacks: DeferredCallbacks) {
  const work = encodeNativeAudioWork(render, hello);
  const output = new Uint8Array(work.outputBytes);
  const effect = vi.fn(() => true);
  const done = callbacks.process({ ...work, input: work.input!, output }, effect);
  return { done, output: new Float32Array(output.buffer), effect };
}

async function start(encodings: readonly ('f32' | 'i16b64')[] = ['f32']) {
  const setupResult = await setup();
  const { handle, define } = setupResult;
  const pulls: FlowPull[] = [];
  handle.onPull(pull => pulls.push(pull));
  expect(handle.signal({ ...hello, encodings, legacy: true, transport: 'legacy' })).toBe(true);
  const callbacks = define.mock.calls[0]![1];
  callbacks.open!(offer);
  return { ...setupResult, pulls, callbacks };
}

it('limits the historical facade to the selected API and admits exactly one matching introduction', async () => {
  const { handle, define, signal } = await setup();
  expect(() => handle.signal({ ...hello, encodings: ['unknown'] })).toThrow(/encoding/);
  const mutable = { ...hello, name: 'Historical', encodings: ['f32', 'i16b64'], legacy: true };
  expect(handle.signal(mutable)).toBe(true);
  mutable.name = 'Replacement';
  expect(handle.signal(mutable)).toBe(false);
  expect(define).toHaveBeenCalledExactlyOnceWith(description, expect.any(Object));
  expect(signal).not.toHaveBeenCalled();
  signal.mockReturnValueOnce(false);
  expect(() => define.mock.calls[0]![1].open!(offer)).toThrow('introduction refused');
  expect(signal).toHaveBeenCalledExactlyOnceWith({ ...hello, transport: 'flow', legacy: false });
  expect(handle.signal({ type: 'ready' }, { transfer: [new ArrayBuffer(8)] })).toBe(false);
});

it('relays only complete samples and reconstructs every unit of a wide historical save and restore', async () => {
  const { callbacks, handle, signal } = await start();
  const incoming = vi.fn();
  const remove = handle.onSignal(incoming);
  const deliver = callbacks.signal!;
  const configure = { type: 'configure', protocol: '0.6.0', channels: 2, encoding: 'f32', blockFrames: 2, sampleRate: 44100 };
  expect(() => deliver(configure)).toThrow('sample rate mismatch');
  const header = { type: 'sample.chunk', id: 'key', frames: 2, serial: 1 };
  deliver({ ...header, offset: 0 }, new Uint8Array(input.slice(0, 2).buffer));
  expect(incoming).not.toHaveBeenCalled();
  deliver({ ...header, offset: 1 }, new Uint8Array(input.slice(2).buffer));
  expect(incoming).toHaveBeenCalledExactlyOnceWith({ type: 'sample.load', id: 'key', frames: 2, pcm: input });
  const text = '🌒'.repeat(65536);
  const restored = { type: 'state.set', state: { device: text } };
  const wire = encodeShellControl(restored);
  deliver(wire.meta, wire.data);
  expect(incoming).toHaveBeenLastCalledWith(restored);
  expect(handle.signal({ type: 'state', id: 'surface', state: text })).toBe(true);
  const receiver = new SurfaceStateReceiver();
  const packet = () => {
    const [meta, data] = signal.mock.calls.at(-1)!;
    if (!meta || typeof meta !== 'object' || !('type' in meta)) throw new Error('Expected state metadata');
    return [meta, data] as const;
  };
  deliver(receiver.begin(...packet()));
  expect(receiver.finish(...packet())).toEqual({ type: 'state', id: 'surface', state: text });
  expect(() => handle.signal({ type: 'state', id: 'surface', state: text + '界' })).toThrow(/state length/);
  expect(() => deliver({ type: 'state.ack', serial: 1 })).toThrow(/receipt/);
  remove();
  deliver({ type: 'sample.drop', id: 'key' });
  expect(incoming).toHaveBeenCalledTimes(2);
});

it('binds immutable intervals, result effects and borrowed samples to one credit, including repeated clocks', async () => {
  const { handle, signal, pulls, callbacks } = await start();
  expect(handle.signal(report)).toBe(false);
  const first = submit(callbacks);
  const pull = pulls[0]!;
  expect(pull.payload).toEqual(render);
  expect(pull.payload).not.toHaveProperty('destination');
  for (const field of ['id', 'start', 'length']) expect(Reflect.set(pull, field, 1)).toBe(false);
  expect(handle.reply('stale', response)).toBe(false);
  expect(handle.reply(pull.id, { ...response, frames: 1, pcm: input.slice(0, 2) })).toBe(false);
  const short = Object.defineProperty(input.slice(0, 2), 'length', { value: 4 });
  expect(handle.reply(pull.id, { ...response, pcm: short })).toBe(false);
  expect(handle.signal({ ...report, t0: 99 })).toBe(false);
  expect(handle.signal(report)).toBe(true);
  expect(first.effect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(report), undefined);
  expect(signal).toHaveBeenCalledTimes(1);
  const borrowed = Float32Array.of(9, ...input, 9);
  const answer = { ...response, pcm: borrowed.subarray(1, 5) };
  expect(handle.reply(pull.id, answer, { transfer: [borrowed.buffer] })).toBe(false);
  expect(handle.reply(pull.id, answer)).toBe(true);
  borrowed.fill(0);
  expect(handle.reply(pull.id, answer)).toBe(false);
  expect(handle.signal(report)).toBe(false);
  await first.done;
  expect(first.output).toEqual(input);
  const next = submit(callbacks);
  const current = pulls[1]!;
  expect(current.id).not.toBe(pull.id);
  expect(handle.reply(pull.id, response)).toBe(false);
  const owned = input.slice();
  const different = new ArrayBuffer(16);
  Object.defineProperty(owned, 'buffer', { value: different });
  expect(handle.reply(current.id, { ...response, pcm: owned }, { transfer: [different] })).toBe(false);
  expect(different.byteLength).toBe(16);
  const pcm = input.slice();
  const recurse = vi.fn(() => handle.reply(current.id, answer));
  expect(handle.reply(current.id, { ...response, get pcm() { recurse(); return pcm; } }, { transfer: [pcm.buffer] })).toBe(true);
  expect(recurse).toHaveReturnedWith(false);
  expect(pcm.byteLength).toBe(0);
  await next.done;
  expect(next.output).toEqual(input);
});

it('confines the old 16-bit fallback to borrowed payloads and accepts valid unpadded historical blocks', async () => {
  const { callbacks, pulls, handle, signal } = await start(['i16b64']);
  const effect = submit(callbacks);
  const { id, payload } = pulls[0]!;
  const raw = String(encodePcm(input, 'i16b64'));
  expect(signal).toHaveBeenCalledExactlyOnceWith({ ...hello, transport: 'flow', legacy: false });
  expect(payload).toEqual({ ...render, input: raw, sidechain: encodePcm(sidechain, 'i16b64') });
  for (const pcm of [input, '', raw + 'X', '!!!!']) expect(handle.reply(id, { ...response, pcm })).toBe(false);
  expect(handle.reply(id, { ...response, pcm: raw.replace(/=+$/, '') })).toBe(true);
  await effect.done;
  expect(effect.output).toEqual(Float32Array.of(8192 / 32767, -16383 / 32767, 0, 4096 / 32767));
});

it('retires unresolved callbacks once on timeout even when a cancellation subscriber throws', async () => {
  const { callbacks, binding, pulls, handle } = await start();
  const job = submit(callbacks);
  const cancel = vi.fn(), closed = vi.fn();
  handle.onCancel(() => { throw new Error('authored cleanup failed'); });
  handle.onCancel(cancel);
  handle.onClosed(closed);
  binding.finish('timeout');
  await job.done;
  expect(cancel).toHaveBeenCalledExactlyOnceWith({ pullId: pulls[0]!.id, reason: 'expired' });
  expect(closed).toHaveBeenCalledExactlyOnceWith('failed');
  expect(handle.signal({ type: 'ready' })).toBe(false);
  expect(handle.reply(pulls[0]!.id, response)).toBe(false);
  expect(handle.close()).toBe(false);
  binding.finish('closed');
  expect(closed).toHaveBeenCalledOnce();
});

it('does not publish a result when its matching processor explicitly fails', async () => {
  const { callbacks, pulls, handle, close, signal } = await start();
  const job = submit(callbacks);
  const cancelled = vi.fn();
  handle.onCancel(cancelled);
  expect(handle.fail('other', 'missing')).toBe(false);
  expect(handle.fail(pulls[0]!.id, 'failure')).toBe(true);
  expect(signal).toHaveBeenLastCalledWith({ type: 'fault', message: 'failure' }, undefined);
  expect(close).toHaveBeenCalledOnce();
  await job.done;
  expect(cancelled).toHaveBeenCalledExactlyOnceWith({ pullId: pulls[0]!.id, reason: 'cancelled' });
});
