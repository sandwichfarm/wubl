import { afterEach, expect, it, vi } from 'vitest';
import type { Callbacks, FlowAPI, Offer } from '@sandwichfarm/flow/types';
import { AUDIO_PROFILE, encodeAudioWork, PROTOCOL_VERSION, SampleSender, encodeShellControl, SurfaceStateReceiver } from '@wubl/protocol';
import type { DeviceDefinition } from '../src/core.ts';
import { runDevice, runProcessor, type RunOptions, type SurfaceApi } from '../src/flow.ts';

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

it('accepts a processor-only entry without a document and rejects private control surfaces', () => {
  const def: DeviceDefinition = { name: 'S', role: 'effect', params: [], pages: [], create: () => ({ render: vi.fn() }) };
  vi.stubGlobal('flow', undefined);
  vi.stubGlobal('document', undefined);
  expect(() => runProcessor(def)).toThrow(/Missing/);
  const define = vi.fn<FlowAPI['define']>();
  const signal = vi.fn(() => true);
  vi.stubGlobal('flow', { define, signal });
  expect(() => runProcessor({ ...def, role: 'instrument' })).toThrow(/host-controlled/);
  expect(() => runProcessor({ ...def, surface: { w: 197, h: 154 } })).toThrow(/host-controlled/);
  runProcessor(def);
  expect(define).toHaveBeenCalledOnce();
  const [, callbacks] = define.mock.calls[0]!;
  callbacks.open!({ ...offer, carrier: 'native' });
  callbacks.signal!(configure);
  expect(signal).toHaveBeenLastCalledWith({ type: 'ready' }, undefined);
});

function nativeRequest(frames = 4) {
  return {
    carrier: 'native' as const, start: 0, count: frames,
    input: new Uint8Array(0), output: new Uint8Array(frames * 8),
    meta: { bpm: 120, playing: true, events: [] },
  };
}

it('prevents work outside a configured session and refuses a change of carrier', () => {
  const { callbacks } = fixture();
  const work = nativeRequest();
  expect(() => callbacks.process(work)).toThrow(/Inactive/);
  callbacks.open!({ ...offer, carrier: 'native' });
  expect(() => callbacks.process(work)).toThrow(/no block/);
  callbacks.signal!(configure);
  expect(() => block(callbacks)).toThrow(/inconsistent/);
  expect(() => callbacks.process({ ...work, input: work.output, meta: { ...work.meta, hasInput: true } })).toThrow();
  callbacks.close!();
  expect(() => callbacks.process(work)).toThrow(/Inactive/);
  const legacy = fixture().callbacks;
  legacy.open!(offer);
  legacy.signal!(configure);
  expect(() => legacy.process(work)).toThrow(/inconsistent/);
});

it('plays the same ordered parameters and note events on native and packed work', () => {
  const packed = fixture();
  const native = fixture();
  packed.callbacks.open!(offer);
  native.callbacks.open!({ ...offer, carrier: 'native' });
  for (const { callbacks } of [packed, native]) callbacks.signal!(configure);
  const start = 2 ** 35;
  const events = [
    { kind: 'param', id: 'level', t: start, value: 0.125 },
    { kind: 'on', note: 62, vel: 1, t: start },
    { kind: 'param', id: 'level', t: start + 2, value: 0.5 },
    { kind: 'param', id: 'level', t: start + 2, value: 0.25 },
    { kind: 'panic', t: start + 3 },
  ];
  const work = nativeRequest();
  const expected = block(packed.callbacks, { t0: start, events });
  expect(native.callbacks.process({ ...work, start, meta: { ...work.meta, events } })).toBeUndefined();
  expect(new Float32Array(work.output.buffer)).toEqual(expected);
  expect(expected).toEqual(Float32Array.of(0.125, 0.125, 0.125, 0.125, 0.25, 0.25, 0, 0));
  expect(native.api.view().params).toEqual(packed.api.view().params);
  expect(native.api.view().activity.has(62)).toBe(true);
});

it('renders through exact native spans without allocating or copying audio storage', () => {
  const main = Float32Array.of(-0, -6.25, 0, 0, 0, 0, 0, 0);
  const side = Float32Array.of(0, 0, 0.25, 0, 0, 0, 0, 0);
  const job = nativeRequest();
  const request = {
    ...job, input: new Uint8Array(main.buffer), auxiliary: new Uint8Array(side.buffer),
    meta: { ...job.meta, hasInput: true, hasSidechain: true },
  };
  const views: ArrayBufferLike[] = [];
  const { callbacks } = fixture({}, {
    role: 'effect', sidechain: true,
    create: () => ({ render(out, _offset, _frames, ctx) {
      views.push(out.buffer, ctx.input!.buffer, ctx.sidechain!.buffer);
      out[0] = ctx.input![0]!;
      out[1] = ctx.input![1]!;
      out[2] = ctx.sidechain![2]!;
    } }),
  });
  callbacks.open!({ ...offer, carrier: 'native' });
  callbacks.signal!(configure);
  const allocations: unknown[] = [];
  const copy = vi.spyOn(Float32Array.prototype, 'set');
  const write = vi.spyOn(DataView.prototype, 'setFloat32');
  const read = vi.spyOn(DataView.prototype, 'getFloat32');
  const floats = Float32Array;
  vi.stubGlobal('Float32Array', new Proxy(floats, {
    construct(target, args) {
      allocations.push(args[0]);
      return Reflect.construct(target, args);
    },
  }));
  try {
    callbacks.process(request);
    expect(copy).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  } finally {
    vi.stubGlobal('Float32Array', floats);
    copy.mockRestore();
    write.mockRestore();
    read.mockRestore();
  }
  expect(allocations).toHaveLength(3);
  const backings = [job.output.buffer, main.buffer, side.buffer];
  for (const [i, backing] of backings.entries()) {
    expect(views[i]).toBe(backing);
    expect(allocations[i]).toBe(backing);
  }
  expect(new Float32Array(job.output.buffer)).toEqual(Float32Array.of(-0, -6.25, 0.25, 0, 0, 0, 0, 0));
});

it('never lends a retained output to a later callback when input or length changes', () => {
  const retained: Float32Array[] = [];
  const { callbacks } = fixture({}, {
    role: 'effect',
    create: () => ({ render(out, _offset, _frames, ctx) {
      for (const previous of retained) previous[0] = 9;
      retained.push(out);
      out[1] = ctx.input ? 0.25 : -0.5;
    } }),
  });
  callbacks.open!({ ...offer, carrier: 'native' });
  callbacks.signal!(configure);
  for (const [index, count] of [4, 4, 8, 4].entries()) {
    const work = nativeRequest(count);
    const input = index === 1 ? {} : { input: new Uint8Array(count * 8), meta: { ...work.meta, hasInput: true } };
    callbacks.process({ ...work, ...input });
    expect(retained[index]!.buffer).toBe(work.output.buffer);
    const owned = structuredClone(work.output, { transfer: [work.output.buffer] });
    expect(retained[index]!.byteLength).toBe(0);
    const pcm = new Float32Array(owned.buffer);
    expect(pcm[0]).toBe(0);
    expect(pcm[1]).toBe(index === 1 ? -0.5 : 0.25);
    expect(pcm.subarray(2).some(Boolean)).toBe(false);
  }
});

it('lends bounded views of the original destination and input for each offline pull', () => {
  const request = nativeRequest(1024);
  const input = new Float32Array(2048).fill(-0.75);
  const calls: number[] = [];
  const { callbacks } = fixture({}, {
    role: 'effect', surface: { w: 60, h: 60 }, offlineSpans: true,
    create: () => ({ render(out, offset, frames, context) {
      expect([offset, frames, context.offline]).toEqual([0, 512, true]);
      expect(context.input!.buffer).toBe(input.buffer);
      expect(out.buffer).toBe(request.output.buffer);
      expect(out.byteOffset).toBe(context.input!.byteOffset);
      calls.push(context.frame);
      out.set(context.input!);
    } }),
  });
  callbacks.open!({ ...offer, carrier: 'native' });
  callbacks.signal!(configure);
  callbacks.process({
    ...request, start: 4096, input: new Uint8Array(input.buffer),
    meta: { ...request.meta, offline: true, offlineBlockFrames: 512, hasInput: true },
  });
  expect(calls).toEqual([4096, 4608]);
  expect(new Float32Array(request.output.buffer)).toEqual(input);
});

it('passes an ordinary scalar tempo directly to the same processor without duplicate timing', () => {
  const request = nativeRequest(512);
  const input = new Float32Array(1024);
  input[0] = -0;
  input[17] = 0.75;
  const { callbacks } = fixture({}, {
    role: 'effect',
    create: () => ({ render(out, offset, frames, context) {
      expect([offset, frames, context.frame, context.bpm]).toEqual([0, 512, 49152, 141.125]);
      expect([context.playing, context.recording, context.offline]).toEqual([true, false, false]);
      expect(context.sidechain).toBeNull();
      expect(context.input!.buffer).toBe(input.buffer);
      expect(out.buffer).toBe(request.output.buffer);
      out[0] = context.input![0]!;
      out[17] = context.input![17]!;
    } }),
  });
  callbacks.open!({ ...offer, carrier: 'native' });
  callbacks.signal!(configure);
  const live = { ...request, start: 49152, meta: 141.125, input: new Uint8Array(input.buffer) };
  expect(callbacks.process(live)).toBeUndefined();
  expect(new Float32Array(request.output.buffer)).toEqual(input);
  expect(() => callbacks.process({ ...live, meta: NaN })).toThrow();
  expect(() => callbacks.process({ ...live, auxiliary: new Uint8Array(4096) })).toThrow();
});

it('propagates direct rendering failure before returning any result or fault signal', () => {
  const { callbacks, signal } = fixture({}, {
    create: () => ({ render(out) { out.fill(1); throw new Error('render failed'); } }),
  });
  callbacks.open!({ ...offer, carrier: 'native' });
  callbacks.signal!(configure);
  signal.mockClear();
  expect(() => callbacks.process(nativeRequest())).toThrow(/render failed/);
  expect(signal).not.toHaveBeenCalled();
});

it('accepts only declared parameter names in both scheduled changes and state restores', () => {
  const param = vi.fn();
  const { callbacks, api, signal } = fixture({}, {
    params: [{ id: 'toString', name: 'COLOR', min: 0, max: 1, default: 0.1 }], pages: [],
    create: () => ({ param, render: vi.fn() }),
  });
  callbacks.open!({ ...offer, carrier: 'native' });
  callbacks.signal!(configure);
  callbacks.signal!({ type: 'state.set', state: { params: { constructor: 0.25, toString: 0.5 }, device: null } });
  const work = nativeRequest();
  const events = [
    { kind: 'param', id: 'hasOwnProperty', t: 1, value: 0.25 },
    { kind: 'param', id: 'toString', t: 2, value: 0.75 },
  ];
  callbacks.process({ ...work, meta: { ...work.meta, events } });
  expect(param.mock.calls).toEqual([['toString', 0.1], ['toString', 0.5], ['toString', 0.75]]);
  expect(Object.keys(api.view().params)).toEqual(['toString']);
  callbacks.signal!({ type: 'state.get', id: 'snapshot' });
  expect(signal).toHaveBeenLastCalledWith({
    type: 'state', id: 'snapshot', state: { params: { toString: 0.75 }, device: null },
  }, undefined);
});

it('saves and restores all UTF-16 units through the device surface binding', () => {
  const setState = vi.fn();
  const { callbacks, api, signal } = fixture({}, { create: () => ({ setState, render: vi.fn() }) });
  const text = '音'.repeat(131_072);
  api.saveState(text);
  expect(signal).not.toHaveBeenCalled();
  callbacks.open!({ ...offer, maxBytes: 4 * 1024 * 1024 });
  callbacks.signal!(configure);
  signal.mockClear();
  api.saveState(text);
  expect(signal).toHaveBeenCalledOnce();
  const receiver = new SurfaceStateReceiver();
  const [begin, prefix] = signal.mock.calls[0]!;
  callbacks.signal!(receiver.begin(begin as Record<string, unknown>, prefix));
  const [end, tail] = signal.mock.calls[1]!;
  expect(receiver.finish(end as Record<string, unknown>, tail)?.state).toBe(text);
  const restore = encodeShellControl({ type: 'state.set', state: { device: text, params: { level: 0.25 } } });
  callbacks.signal!(restore.meta, restore.data);
  expect(setState).toHaveBeenCalledExactlyOnceWith(text);
  expect(api.view().params.level).toBe(0.25);
  callbacks.close!();
  api.saveState(text);
  expect(signal).toHaveBeenCalledTimes(2);
});
