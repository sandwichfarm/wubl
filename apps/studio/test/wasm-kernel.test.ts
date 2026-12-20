import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { definition as poly } from '../../../devices/poly/src/device.ts';
import { definition as saturate, LATENCY } from '../../../devices/fx-saturate/src/device.ts';
import { createDeviceCore, type DeviceDefinition } from '../../../packages/device/src/core.ts';
import type { DeviceEvent, DeviceToShell } from '../../../packages/protocol/src/index.ts';
import { createWasmDeviceProcessor, WASM_MAX_FRAMES, WASM_PARAM_IDS, WasmKernel, WasmKernelPool, type WasmDeviceKind } from '../../../experiments/dsp-wasm/host/kernel.ts';

const modules = {
  poly: load('poly'),
  'fx-saturate': load('fx-saturate'),
};

function load(kind: WasmDeviceKind): WebAssembly.Module {
  return new WebAssembly.Module(new Uint8Array(readFileSync(
    new URL(`../../../experiments/dsp-wasm/wasm/${kind}.wasm`, import.meta.url),
  )));
}

function harness(definition: DeviceDefinition, sampleRate: number) {
  const messages: DeviceToShell[] = [];
  const core = createDeviceCore(definition, (message) => messages.push(message));
  core.start();
  const send = (payload: unknown): DeviceToShell | undefined => {
    messages.length = 0;
    core.handle(payload);
    expect(messages.find((message) => message.type === 'fault')).toBeUndefined();
    return messages.at(-1);
  };
  const configure = () => expect(send({ type: 'configure', sampleRate, blockFrames: 128, encoding: 'f32' })).toEqual({ type: 'ready' });
  configure();
  return {
    hello: core.hello,
    configure,
    state(params: Record<string, number>) { send({ type: 'state.set', state: { params, device: null } }); },
    snapshot() { return send({ type: 'state.get', id: 'snapshot' }); },
    render(t0: number, frames: number, events: DeviceEvent[], input?: Float32Array): Float32Array {
      const message = send({ type: 'render', t0, frames, events, input, bpm: 137, playing: true });
      expect(message).toMatchObject({ type: 'block', t0, frames, ms: 0 });
      if (message?.type !== 'block' || !(message.pcm instanceof Float32Array)) throw new Error('Expected f32 PCM');
      return message.pcm;
    },
  };
}

function devices(kind: WasmDeviceKind, definition: DeviceDefinition, sampleRate: number) {
  expect(WASM_PARAM_IDS[kind]).toEqual(definition.params.map(({ id }) => id));
  const js = harness(definition, sampleRate);
  const wasm = harness({ ...definition, create: (env) => createWasmDeviceProcessor(kind, modules[kind], env.sampleRate) }, sampleRate);
  expect(wasm.hello).toEqual(js.hello);
  return { js, wasm };
}

function compare(actual: Float32Array, expected: Float32Array): void {
  expect(actual.length).toBe(expected.length);
  let peakError = 0;
  let squaredError = 0;
  for (let i = 0; i < actual.length; i++) {
    const error = actual[i]! - expected[i]!;
    peakError = Math.max(peakError, Math.abs(error));
    squaredError += error * error;
  }
  expect(peakError).toBeLessThan(2e-6);
  expect(Math.sqrt(squaredError / actual.length)).toBeLessThan(2e-7);
}

function parameter(t: number, id: string, value: number): DeviceEvent {
  return { kind: 'param', t, id, value };
}

function expression(t: number, note: number, bend: number, slide: number, pressure: number): DeviceEvent {
  return { kind: 'data', t, data: { action: 'expression', note, bend, slide, pressure } };
}

function inputPcm(start: number, frames: number): Float32Array {
  return Float32Array.from({ length: frames * 2 }, (_, index) => {
    const i = start + (index >> 1);
    return index % 2 === 0
      ? 1.5 * Math.sin(i * 0.091) + 0.42 * Math.cos(i * 0.43)
      : 0.64 * Math.cos(i * 0.13) - 0.7 * Math.sin(i * 1.3) + 0.33;
  });
}

describe('bundled synchronous WASM DSP kernels', () => {
  it('replays adjacent blocks independently and rejects out-of-range checkpoints', () => {
    for (const kind of Object.keys(modules) as WasmDeviceKind[]) {
      const k = new WasmKernel(kind, modules[kind], 48000);
      expect(() => k.restore(1)).toThrow();
      expect(() => k.checkpoint(2)).toThrow(RangeError);
      expect(() => k.restore(-1)).toThrow(RangeError);
      k.noteOn(60, 0.9);
      k.input.fill(0.7);
      const samples = () => { k.render(512); return k.output.slice(0, 1024); };
      k.checkpoint(0);
      const first = samples();
      k.checkpoint(1);
      const second = samples();
      k.restore(0);
      expect(samples()).toEqual(first);
      k.panic();
      k.restore(1);
      expect(samples()).toEqual(second);
    }
  });

  it('uses independent fixed-memory instances and rejects invalid audio calls', () => {
    for (const kind of Object.keys(modules) as WasmDeviceKind[]) {
      const module = modules[kind];
      expect(WebAssembly.Module.imports(module)).toHaveLength(0);
      const raw = new WebAssembly.Instance(module).exports as { memory: WebAssembly.Memory; dsp_render: (frames: number) => number };
      expect(raw.dsp_render(1)).toBe(-2);
      expect(raw.dsp_render(WASM_MAX_FRAMES + 1)).toBe(-1);
      expect(raw.memory.buffer.byteLength).toBe(8 * 65536);
      expect(() => raw.memory.grow(1)).toThrow(RangeError);
      const a = new WasmKernel(kind, module, 48000);
      const b = new WasmKernel(kind, module, 48000);
      expect(a.latency).toBe(kind === 'poly' ? 0 : LATENCY);
      expect(() => new WasmKernel(kind, module, 0)).toThrow(RangeError);
      expect(() => a.render(0)).toThrow(RangeError);
      expect(() => a.render(1.5)).toThrow(RangeError);
      expect(() => a.render(WASM_MAX_FRAMES + 1)).toThrow(RangeError);
      expect(() => a.param(WASM_PARAM_IDS[kind].length, 0)).toThrow(RangeError);
      expect(() => a.param(0, Number.NaN)).toThrow(RangeError);
      expect(() => a.expression(60, Number.NaN, 0, 0)).toThrow(RangeError);
      expect(a.input.length).toBe(WASM_MAX_FRAMES * 2);
      expect(a.output.buffer).toBe(a.input.buffer);
      expect(a.output.buffer).not.toBe(b.output.buffer);
      a.input.fill(0.7, 0, 256);
      a.noteOn(60, 0.8);
      a.render(128);
      b.render(128);
      expect(a.output.subarray(0, 256).some((sample) => Math.abs(sample) > 0.01)).toBe(true);
      expect(b.output.subarray(0, 256).every((sample) => sample === 0)).toBe(true);
    }
    expect(() => new WasmKernel('poly', modules['fx-saturate'], 48000)).toThrow(/ABI/);
  });

  for (const sampleRate of [44100, 96000]) {
    it(`matches poly notes, voice allocation, envelopes and automation at ${sampleRate} Hz`, () => {
      const { js, wasm } = devices('poly', poly, sampleRate);
      const patch = {
        wave1: 1, wave2: 2, detune: 33, tune2: -4.5, osc1: 90, osc2: 52, sub: 72, noise: 47,
        cutoff: 560, res: 79, envamt: -70, keytrk: 82, fatk: 1, fdec: 28, fsus: 62, frel: 73,
        atk: 2, dec: 52, sus: 81, rel: 39, glide: 25, unison: 1, spread: 93, drive: 67,
      };
      js.state(patch);
      wasm.state(patch);
      expect(wasm.snapshot()).toEqual(js.snapshot());
      const t0 = 36007;
      const start: DeviceEvent[] = [
        parameter(t0 + 29, 'wave1', 3),
        ...Array.from({ length: 10 }, (_, i): DeviceEvent => ({ kind: 'on', note: 49 + i * 2, vel: 0.35 + i / 16, t: t0 + 29 + i * 3 })),
        { kind: 'on', note: 55, vel: 1.1, t: t0 + 67 },
        parameter(t0 + 73, 'envamt', 59),
        parameter(t0 + 85, 'unison', 0),
        { kind: 'off', note: 55, t: t0 + 91 },
        { kind: 'on', note: 74.38, vel: 0.69, t: t0 + 101 },
        { kind: 'on', note: 80, vel: 0, t: t0 + 113 },
        parameter(t0 + 128, 'wave2', 0),
      ];
      const first = wasm.render(t0, 128, start);
      compare(first, js.render(t0, 128, start));
      expect(first.subarray(0, 29 * 2).every((sample) => sample === 0)).toBe(true);
      expect(first[29 * 2]).not.toBe(0);
      const automation: DeviceEvent[] = [
        parameter(t0 + 137, 'unison', 1),
        parameter(t0 + 231, 'cutoff', 6172),
        parameter(t0 + 232, 'res', 92),
        parameter(t0 + 233, 'tune2', 5.5),
        parameter(t0 + 247, 'frel', 5),
        ...[53, 55, 57, 59, 61, 63, 65, 67, 74.38].map((note, i): DeviceEvent => ({ kind: 'off', t: t0 + 260 + 11 * i, note })),
        parameter(t0 + 403, 'rel', 5),
      ];
      compare(wasm.render(t0 + 128, 397, automation), js.render(t0 + 128, 397, automation));
      compare(wasm.render(t0 + 525, 1517, []), js.render(t0 + 525, 1517, []));
      const restart: DeviceEvent[] = [
        { kind: 'panic', t: t0 + 2048 },
        parameter(t0 + 2051, 'sub', 13),
        { kind: 'on', note: 57, vel: 0.87, t: t0 + 2051 },
      ];
      compare(wasm.render(t0 + 2042, WASM_MAX_FRAMES, restart), js.render(t0 + 2042, WASM_MAX_FRAMES, restart));
      expect(wasm.snapshot()).toEqual(js.snapshot());
      js.configure();
      wasm.configure();
      expect(wasm.snapshot()).toEqual(js.snapshot());
      const reset = [{ kind: 'on', t: 1, note: 57, vel: 0.87 }] satisfies DeviceEvent[];
      compare(wasm.render(0, 128, reset), js.render(0, 128, reset));
    });

    it(`matches fx-saturate's wet and blended paths under automation at ${sampleRate} Hz`, () => {
      const { js, wasm } = devices('fx-saturate', saturate, sampleRate);
      const patch = { type: 2, drive: 11.6, tone: 75, out: 10.1, mix: 100 };
      js.state(patch);
      wasm.state(patch);
      const first = inputPcm(0, 97);
      compare(wasm.render(0, 97, [], first), js.render(0, 97, [], first));
      const events: DeviceEvent[] = [
        parameter(104, 'type', 0), parameter(173, 'type', 1), parameter(221, 'drive', 2.7),
        parameter(313, 'tone', -83), parameter(319, 'mix', 2.2), parameter(452, 'mix', 48.3),
        parameter(484, 'type', 2), parameter(521, 'out', -14), parameter(683, 'tone', 52),
        { kind: 'panic', t: 1023 }, parameter(1051, 'mix', 76),
      ];
      const automated = inputPcm(97, 2048);
      compare(wasm.render(97, 2048, events, automated), js.render(97, 2048, events, automated));
      compare(wasm.render(2145, 192, []), js.render(2145, 192, []));
      const silence: DeviceEvent[] = [{ kind: 'panic', t: 2337 }];
      expect(wasm.render(2337, 128, silence).every((sample) => sample === 0)).toBe(true);
      expect(js.render(2337, 128, silence).every((sample) => sample === 0)).toBe(true);
      expect(wasm.snapshot()).toEqual(js.snapshot());
    });
  }

  it('preserves bit-exact fx-saturate dry delay over segment and block boundaries', () => {
    const { js, wasm } = devices('fx-saturate', saturate, 48000);
    const a = new Float32Array(14 * 2);
    const b = new Float32Array(35 * 2);
    for (const device of [js, wasm]) device.state({ mix: 0 });
    a[0] = 0.625;
    a[9] = -0.75;
    const expected = new Float32Array(b.length);
    expected[(LATENCY - 14) * 2] = 0.625;
    expected[(LATENCY - 14) * 2 + 9] = -0.75;
    expect(wasm.render(0, 14, [], a)).toEqual(new Float32Array(a.length));
    expect(js.render(0, 14, [], a)).toEqual(new Float32Array(a.length));
    const event = [parameter(19, 'tone', 60)];
    expect(wasm.render(14, 35, event, b)).toEqual(expected);
    expect(js.render(14, 35, event, b)).toEqual(expected);
  });
});

it.each([44100, 96000])('matches independent per-note expression, release and retrigger at %i Hz', (sampleRate) => {
  const { js, wasm } = devices('poly', poly, sampleRate);
  const patch = { noise: 0, atk: 1, rel: 170, cutoff: 860, unison: 1 };
  const neutral = harness(poly, sampleRate);
  for (const device of [js, wasm, neutral]) device.state(patch);
  const t0 = 2048;
  const start: DeviceEvent[] = [
    expression(t0 + 1, 60, 12, 1, 1),
    { kind: 'on', t: t0 + 4, note: 60, vel: 0.94 },
    expression(t0 + 4, 60, 5.8125, 0.83, 0.52),
    { kind: 'on', t: t0 + 19, note: 67.125, vel: 0.78 },
    expression(t0 + 24, 67.125, -2.25001, -0.75, 0.12),
    expression(t0 + 49, 60, 62, 1.5, 1.75),
    { kind: 'data', t: t0 + 61, data: { action: 'expression', note: 60, bend: NaN, slide: 1, pressure: 1 } },
  ];
  const first = wasm.render(t0, 128, start);
  compare(first, js.render(t0, 128, start));
  const untouched = neutral.render(t0, 128, start.map(e => e.kind === 'data' ? expression(e.t, 60, 0, 0, 0) : e));
  expect(first.some((sample, i) => Math.abs(sample - untouched[i]!) > 0.01)).toBe(true);

  const release: DeviceEvent[] = [
    { kind: 'off', t: t0 + 133, note: 60 },
    expression(t0 + 135, 60, -48, -1, 0),
    expression(t0 + 181, 67.125, 0.020192, 0.6, 0.9),
    { kind: 'off', t: t0 + 271, note: 67.125 },
    { kind: 'on', t: t0 + 333, note: 60, vel: 0.49 },
    { kind: 'off', t: t0 + 334, note: 60 },
    { kind: 'data', t: t0 + 397, data: { action: 'unsupported', note: 60, bend: 1, slide: 1, pressure: 1 } },
  ];
  compare(wasm.render(t0 + 128, 512, release), js.render(t0 + 128, 512, release));
  compare(wasm.render(t0 + 640, 512, []), js.render(t0 + 640, 512, []));
});

interface ReferenceSegment {
  frames: number;
  params?: Record<string, number>;
  on?: [number, number][];
  off?: number[];
  panic?: boolean;
  check: [number, number][];
}

it('keeps the PCM checked by native Wasmtime anchored to the TypeScript devices', () => {
  const reference: { sampleRate: number; devices: Record<WasmDeviceKind, ReferenceSegment[]> } = JSON.parse(readFileSync(
    new URL('../../../experiments/dsp-wasm/reference.json', import.meta.url), 'utf8',
  ));
  for (const [kind, definition] of [['poly', poly], ['fx-saturate', saturate]] as const) {
    const js = harness(definition, reference.sampleRate);
    let t0 = 0;
    for (const step of reference.devices[kind]) {
      const events: DeviceEvent[] = [];
      if (step.panic) events.push({ kind: 'panic', t: t0 });
      for (const [id, value] of Object.entries(step.params ?? {})) events.push(parameter(t0, id, value));
      for (const [note, vel] of step.on ?? []) events.push({ kind: 'on', t: t0, note, vel });
      for (const note of step.off ?? []) events.push({ kind: 'off', t: t0, note });
      const input = kind === 'fx-saturate' ? Float32Array.from({ length: step.frames * 2 }, (_, index) => {
        const frame = t0 + (index >> 1);
        return index % 2 === 0 ? (frame * 73 % 129 - 64) / 32 : (frame * 47 % 89 - 44) / 64;
      }) : undefined;
      const pcm = js.render(t0, step.frames, events, input);
      for (const [index, expected] of step.check) {
        // The reference stores enough decimal digits to round-trip the original f32 PCM.
        expect(pcm[index]).toBe(Math.fround(expected));
      }
      t0 += step.frames;
    }
  }
});


describe('trusted WASM banks', () => {
  it('bounds 128 processors to sixteen instances and invalidates released handles', () => {
    const pool = new WasmKernelPool(modules, 48000);
    const kernels = Array.from({ length: 128 }, () => pool.acquire('poly'));
    expect(pool.instances).toBe(16);
    expect(() => pool.acquire('poly')).toThrow();
    const stale = kernels[1]!;
    stale.noteOn(60, 0.8);
    stale.close();
    const replacement = pool.acquire('poly');
    expect(pool.instances).toBe(16);
    expect(() => stale.noteOn(61, 0.8)).toThrow();
    stale.close();
    replacement.noteOn(64, 0.8);
    expect(() => replacement.render(513)).toThrow();
    for (const kernel of kernels) kernel.close();
    replacement.close();
    expect(pool.instances).toBe(0);
  });

  it('isolates PCM and checkpoint state between live slots and clears recycled buffers', () => {
    const pool = new WasmKernelPool(modules, 48000);
    const a = pool.acquire('poly'), b = pool.acquire('poly');
    a.noteOn(60, 0.8);
    b.noteOn(67, 0.7);
    a.checkpoint(); b.checkpoint();
    a.render(512); const first = a.output.slice(0, 1024);
    b.render(512); const second = b.output.slice(0, 1024);
    expect(first).not.toEqual(second);
    a.restore(); b.restore();
    b.render(512); a.render(512);
    expect(a.output.slice(0, 1024)).toEqual(first);
    expect(b.output.slice(0, 1024)).toEqual(second);
    b.close();
    const c = pool.acquire('poly');
    expect(c.input.every(value => value === 0)).toBe(true);
    expect(c.output.every(value => value === 0)).toBe(true);
    a.close(); c.close();
  });
});
