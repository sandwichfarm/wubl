import { expect, it, vi } from 'vitest';
import * as flowValues from '../src/flow.ts';
import { decodeNativeAudioResult, decodeNativeAudioWork, encodeNativeAudioWork, type Hello } from '../src/index.ts';

const effect = {
  type: 'hello', protocol: '0.6.0', transport: 'flow', name: 'Meter', role: 'effect',
  params: [], pages: [], encodings: ['f32'], sidechain: true,
} as const satisfies Hello;
const live = { type: 'render', t0: 0, frames: 512, events: [], bpm: 120, playing: true };

type Cost = {
  /** Successful sample inspections in the profile's direct classifier. */
  reads: number;
  /** Bytes constructed without an existing backing store. */
  bytes: number;
  /** Constructor calls including zero-copy views. */
  views: Record<string, number>;
};

// Observe constructors and numerical reads only while the profile executes.
// Session transfer, the fresh guest destination and DSP are outside this scope.
function measure(run: () => void): Cost {
  const cost: Cost = { reads: 0, bytes: 0, views: {} };
  const abs = Math.abs;
  const inspect = vi.spyOn(Math, 'abs').mockImplementation(sample => {
    cost.reads++;
    return abs(sample);
  });
  try {
    for (const ctor of [Uint8Array, Uint32Array, Float32Array, DataView]) {
      vi.stubGlobal(ctor.name, new Proxy(ctor, {
        construct(target, args) {
          const value: object = Reflect.construct(target, args);
          if (!ArrayBuffer.isView(value)) throw new Error('Expected an audio view');
          cost.views[ctor.name] = (cost.views[ctor.name] ?? 0) + 1;
          if (!(args[0] instanceof ArrayBuffer)) cost.bytes += value.byteLength;
          return value;
        },
      }));
    }
    run();
  } finally {
    inspect.mockRestore();
    vi.unstubAllGlobals();
  }
  return cost;
}

function profile(input?: Float32Array, sidechain?: Float32Array) {
  const render = { ...live, ...(input && { input }), ...(sidechain && { sidechain }) };
  const output = new Uint8Array(4096);
  const empty = new Uint8Array(0);
  return measure(() => {
    const work = encodeNativeAudioWork(render, effect, true, true);
    const { meta, start, count, auxiliary } = work;
    decodeNativeAudioWork({ carrier: 'native', input: work.input ?? empty, auxiliary, start, count, meta, output });
    decodeNativeAudioResult({ id: 1, data: output, start, count, elapsedMs: 0 }, work.bypass);
  });
}

it('allocates views only and inspects each authorized plane exactly once on ordinary work', () => {
  expect(profile()).toEqual({ reads: 1024, bytes: 0, views: { Float32Array: 2 } });
  const input = new Float32Array(1024);
  const side = new Float32Array(1024);
  expect(profile(input)).toEqual({ reads: 2048, bytes: 0, views: { Uint8Array: 1, Float32Array: 3 } });
  expect(profile(input, side)).toEqual({ reads: 3072, bytes: 0, views: { Uint8Array: 2, Float32Array: 4 } });
});

it('bounds each additional allocation to the disclosed slice or the warm main witness', () => {
  const slab = new Float32Array(8192);
  const input = slab.subarray(512, 1536);
  expect(profile(input)).toEqual({ reads: 2048, bytes: 4096, views: { Uint8Array: 2, Float32Array: 3 } });
  const hot = new Float32Array(1024).fill(5);
  expect(profile(hot)).toEqual({
    reads: 2048, bytes: 4096, views: { Uint8Array: 2, Float32Array: 3, DataView: 1 },
  });
  input[1023] = -9;
  expect(profile(input, slab.subarray(2048, 3072))).toMatchObject({ reads: 3072, bytes: 3 * 4096 });
});

it('emits bounded scalar edits as a complete ordered map without a generic value walk', () => {
  const input = new Float32Array(1024);
  const events = [
    { t: 0, kind: 'off', note: 0 },
    { t: 0, kind: 'on', note: 127, vel: 0.125 },
    { t: 1, kind: 'param', id: 'gain', value: 0.25 },
    { t: 511, kind: 'panic' },
  ];
  const render = { ...live, input, events };
  const walk = vi.spyOn(flowValues, 'flowPayload');
  try {
    const native = encodeNativeAudioWork(render, effect, true, true);
    expect(native.moveInput).toBe(true);
    expect(native.meta).toStrictEqual({ bpm: 120, events, playing: true, hasInput: true });
    expect(Object.keys(native.meta)).toEqual(['bpm', 'events', 'playing', 'hasInput']);
    expect(walk).not.toHaveBeenCalled();
    const authored = encodeNativeAudioWork(render, effect, true);
    expect(authored.meta).toStrictEqual(native.meta);
    const extended = { ...events[3], note: undefined };
    const longer = encodeNativeAudioWork({ ...render, events: [...events, extended] }, effect, true, true);
    expect(longer.meta).toStrictEqual({ bpm: 120, events: [...events, events[3]], playing: true, hasInput: true });
    expect(walk).toHaveBeenCalledTimes(2);
  } finally {
    walk.mockRestore();
  }
});
