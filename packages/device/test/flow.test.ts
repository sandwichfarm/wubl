import { afterEach, expect, it, vi } from 'vitest';
import type { Callbacks, FlowAPI, Offer } from '@sandwichfarm/flow/types';
import { AUDIO_PROFILE, encodeAudioWork, PROTOCOL_VERSION, SampleSender } from '@wubl/protocol';
import type { DeviceDefinition } from '../src/core.ts';
import { runDevice, type RunOptions, type SurfaceApi } from '../src/flow.ts';

const offer: Offer = { profile: AUDIO_PROFILE, rate: 48000, capacity: 4, maxBytes: 65536, minor: 0 };
const configure = { type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: offer.rate, blockFrames: 512, channels: 2, encoding: 'f32' };

function fixture(options: RunOptions = {}, definition: Partial<DeviceDefinition> = {}) {
  const define = vi.fn<FlowAPI['define']>();
  const signal = vi.fn<FlowAPI['signal']>(() => true);
  const surface = vi.fn<(root: HTMLElement, api: SurfaceApi) => void>();
  const dispose = vi.fn();
  const element = () => ({ style: {}, append: vi.fn() });
  vi.stubGlobal('flow', { define, signal });
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    documentElement: element(), body: element(), createElement: element,
  }));
  runDevice({
    name: 'Envelope', role: 'instrument', surface: { w: 240, h: 128 },
    params: [{ id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.5 }],
    pages: [{ name: 'Level', params: ['level'] }],
    create() {
      let amplitude = 0;
      let enabled = false;
      return {
        param: (_, value) => { amplitude = value; },
        noteOn: () => { enabled = true; },
        panic: () => { enabled = false; },
        render: (out, start, count) => { if (enabled) out.fill(amplitude, start * 2, (start + count) * 2); },
        dispose,
      };
    },
    ...definition,
  }, { surface, ...options });
  const [description, callbacks] = define.mock.calls[0]!;
  return { description, callbacks, signal, dispose, api: surface.mock.calls[0]![1] };
}

function block(callbacks: Callbacks, request: Record<string, unknown> = {}) {
  const work = encodeAudioWork({ type: 'render', t0: 0, frames: 4, events: [], bpm: 120, playing: true, ...request });
  const output = new Uint8Array(work.outputBytes + 8).subarray(4, -4);
  expect(callbacks.process({ ...work, output })).toMatchObject({ ms: expect.any(Number) });
  return new Float32Array(output.buffer, output.byteOffset, output.byteLength / 4);
}

afterEach(() => vi.unstubAllGlobals());

it('stays dormant outside standalone FLOW, including in an old shell with its own API', () => {
  const onOpened = vi.fn();
  vi.stubGlobal('flow', undefined);
  vi.stubGlobal('napplet', { flow: { onOpened } });
  runDevice({ name: 'Demo', role: 'effect', params: [], pages: [], create: () => ({ render: vi.fn() }) });
  expect(onOpened).not.toHaveBeenCalled();
  expect(() => fixture({}, { encodings: ['i16b64'] })).toThrow(/f32/);
});

it('introduces one f32 device and commits ordered edits only at their target sample', () => {
  const { description, callbacks, signal, api, dispose } = fixture();
  expect(description).toEqual({ profile: AUDIO_PROFILE, role: 'instrument', name: 'Envelope' });
  api.setParam('level', 0.25);
  expect(signal).not.toHaveBeenCalled();
  callbacks.open!(offer);
  expect(signal).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'hello', transport: 'flow', encodings: ['f32'] }), undefined);
  callbacks.signal!(configure);
  api.setParam('level', 0.25);
  expect(signal.mock.calls.slice(1).map(([m]) => m)).toEqual([{ type: 'ready' }, { type: 'param', id: 'level', value: 0.25 }]);
  expect(api.view().params.level).toBe(0.5);
  const first = block(callbacks, { t0: 1200, events: [
    { t: 1201, kind: 'on', note: 50, vel: 1 },
    { t: 1202, kind: 'param', id: 'level', value: 0.75 },
    { t: 1202, kind: 'param', id: 'level', value: 0.25 },
  ] });
  expect(api.view().activity.has(50)).toBe(true);
  expect(api.view().params.level).toBe(0.25);
  expect(block(callbacks, { t0: 1204, events: [{ t: 1204, kind: 'panic' }] })).toEqual(new Float32Array(8));
  expect(first).toEqual(Float32Array.of(0, 0, 0.5, 0.5, 0.25, 0.25, 0.25, 0.25));
  callbacks.close!();
  api.setParam('level', 0.5);
  expect(signal).toHaveBeenCalledTimes(3);
  expect(dispose).toHaveBeenCalledOnce();
});

it('sends a complete patch as one checked signal while active and propagates refusal', () => {
  const params = Array.from({ length: 256 }, (_, i) => ({ id: 'p' + i, name: 'P' + i, min: 0, max: 1, default: 0 }));
  const changes = params.map(({ id }, i) => ({ id, value: (i + 1) / 256 }));
  const { callbacks, signal, api } = fixture({}, { params, pages: [] });
  api.setParams!(changes);
  expect(signal).not.toHaveBeenCalled();
  callbacks.open!(offer);
  callbacks.signal!(configure);
  signal.mockClear();
  api.setParams!(changes);
  expect(signal.mock.calls).toEqual([[{ type: 'param.batch', changes }, undefined]]);
  expect(api.view().params.p255).toBe(0);
  expect(() => api.setParams!([changes[0]!, changes[0]!])).toThrow();
  expect(signal).toHaveBeenCalledOnce();
  signal.mockReturnValueOnce(false);
  expect(() => api.setParams!(changes)).toThrow(/refused/);
  callbacks.close!();
  api.setParams!(changes);
  expect(signal).toHaveBeenCalledTimes(2);
});

it('round trips motion, personal state and capture without granting sensor access', () => {
  const motion = vi.fn();
  const fullscreen = vi.fn();
  const { callbacks, api, signal } = fixture({ motion, fullscreen, capture: () => ({ pose: 3 }) });
  callbacks.open!(offer);
  callbacks.signal!(configure);
  api.motion!(true);
  const denied = { type: 'motion', status: 'denied' };
  callbacks.signal!(denied);
  expect(motion).toHaveBeenCalledWith(denied);
  api.fullscreen!(true);
  const expanded = { type: 'fullscreen', active: true, available: true };
  callbacks.signal!(expanded);
  expect(fullscreen).toHaveBeenCalledWith(expanded);
  api.gesture({ x: 4 });
  api.saveState('preset');
  callbacks.signal!({ type: 'capture', id: 'clip-3' });
  expect(signal.mock.calls.slice(2).map(([m]) => m)).toEqual([
    { type: 'motion', enabled: true },
    { type: 'fullscreen', enabled: true },
    { type: 'state', id: 'gesture', state: { x: 4 } },
    { type: 'state', id: 'surface', state: 'preset' },
    { type: 'state', id: 'clip-3', state: { pose: 3 } },
  ]);
});

it('honors completion credits before a sample is used and retains it across configuration', () => {
  const sample = 'sha256:' + 'a'.repeat(64);
  const pcm = Float32Array.from({ length: 65536 }, (_, i) => i % 2 ? -0.5 : 0.5);
  const { callbacks, signal } = fixture({}, {
    samples: true,
    create: ({ samples }) => ({
      render(out) {
        const input = samples.get(sample);
        if (input) out.set(input.subarray(0, out.length));
      },
    }),
  });
  callbacks.open!(offer);
  callbacks.signal!(configure);
  const chunks: Parameters<FlowAPI['signal']>[] = [];
  const sender = new SampleSender((...chunk) => { chunks.push(chunk); return true; }, offer.maxBytes);
  sender.begin({ type: 'sample.load', id: sample, frames: pcm.length / 2, pcm });
  let count = 0;
  while (sender.pending && count < 64) {
    callbacks.signal!(...chunks.shift()!);
    expect(sender.accept(...signal.mock.calls.at(-1)!)).toBe(true);
    count++;
  }
  expect(count).toBeGreaterThan(1);
  expect(sender.pending).toBe(false);
  callbacks.signal!(configure);
  expect(block(callbacks)).toEqual(pcm.slice(0, 8));
  callbacks.signal!({ type: 'sample.drop', id: sample });
  expect(block(callbacks)).toEqual(new Float32Array(8));
});

it('preserves both stereo planes and silence on a malformed sidechain', () => {
  const { callbacks } = fixture({}, {
    role: 'effect', sidechain: true,
    create: () => ({
      render(out, _offset, _frames, { input, sidechain }) {
        for (let i = 0; i < out.length; i++) out[i] = input![i]! + (sidechain?.[i] ?? 0);
      },
    }),
  });
  callbacks.open!(offer);
  callbacks.signal!(configure);
  const input = Float32Array.of(0, 0.5, 0, -0.5, 0.25, 0, -0.25, 0);
  expect(block(callbacks, { input, sidechain: input })).toEqual(input.map(x => x * 2));
  expect(block(callbacks, { input, sidechain: new Float32Array(3) })).toEqual(input);
});

it('fails refused signals, work without a configured processor and rate substitutions', () => {
  const { callbacks, signal } = fixture();
  expect(() => callbacks.signal!(configure)).toThrow(/started/);
  callbacks.open!(offer);
  expect(() => block(callbacks)).toThrow(/no block/);
  expect(() => callbacks.signal!({ ...configure, sampleRate: 44100 })).toThrow(/rate/);
  expect(() => callbacks.signal!({ ...configure, encoding: 'i16b64' })).toThrow();
  signal.mockReturnValue(false);
  expect(() => callbacks.signal!({ type: 'state.get', id: 'one' })).toThrow(/refused/);
});

it('waits for preparation, handles rejection and suppresses a late completion after close', async () => {
  const pending = Promise.withResolvers<void>();
  const { callbacks, signal } = fixture({ prepare: pending.promise });
  callbacks.open!(offer);
  expect(signal).not.toHaveBeenCalled();
  pending.resolve();
  await pending.promise;
  await Promise.resolve();
  expect(signal).toHaveBeenCalledWith(expect.objectContaining({ type: 'hello' }), undefined);
  const rejected = fixture({ prepare: Promise.reject(new Error('unavailable')) });
  rejected.callbacks.open!(offer);
  const closed = fixture({ prepare: Promise.resolve() });
  closed.callbacks.open!(offer);
  closed.callbacks.close!();
  await Promise.resolve();
  await Promise.resolve();
  expect(closed.signal).not.toHaveBeenCalled();
  expect(() => rejected.callbacks.signal!(configure)).toThrow(/started/);
  expect(rejected.signal).toHaveBeenCalledWith({ type: 'fault', message: 'Device initialization failed' }, undefined);
});

it('delivers timed data to the processor at the same sample on each channel', () => {
  const { callbacks } = fixture({}, {
    create() {
      let level = 0;
      return {
        data(value) { if (typeof value === 'number') level = value; },
        render(out, offset, frames) { out.fill(level, offset * 2, (offset + frames) * 2); },
      };
    },
  });
  callbacks.open!(offer);
  callbacks.signal!(configure);
  const pcm = block(callbacks, { events: [{ t: 2, kind: 'data', data: 0.125 }] });
  expect(pcm).toEqual(Float32Array.of(0, 0, 0, 0, 0.125, 0.125, 0.125, 0.125));
});
