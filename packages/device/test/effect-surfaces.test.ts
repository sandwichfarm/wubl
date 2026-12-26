import { afterEach, expect, it, vi } from 'vitest';
import type { FlowAPI } from '@sandwichfarm/flow/types';
import { AUDIO_PROFILE, encodeAudioWork, PROTOCOL_VERSION } from '@wubl/protocol';

const pages = import.meta.glob('../../../devices/fx-{eq,limit,squash}/src/main.ts');

afterEach(() => { vi.unstubAllGlobals(); });

class Control extends EventTarget {
  style = {};
  dataset: Record<string, string> = {};
  parentElement?: Control;
  append(...children: Control[]) { for (const child of children) child.parentElement = this; }
  setAttribute = vi.fn();
  setPointerCapture = vi.fn();
  pointer(type: string, clientY: number) {
    this.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { clientY, pointerId: 1 }));
  }
}

// Keep the points passed to canvas so the EQ can be checked against the actual audio, without a display.
class Curve {
  y: number[] = [];
  moveTo(_x: number, y: number) { this.y.push(y); }
  lineTo(_x: number, y: number) { this.y.push(y); }
  closePath = vi.fn();
}

function canvas() {
  const traces: Curve[] = [];
  const ctx = {
    beginPath: vi.fn(), fill: vi.fn(), arc: vi.fn(), lineTo: vi.fn(), moveTo: vi.fn(), clip: vi.fn(),
    fillText: vi.fn(), scale: vi.fn(), save: vi.fn(), restore: vi.fn(), fillRect: vi.fn(), rect: vi.fn(),
    measureText: (s: string) => ({ width: s.length * 6 }), setLineDash: vi.fn(),
    stroke(path?: Curve) { if (path) traces.push(path); },
  };
  return { traces, getContext: () => ctx };
}

async function mount(name: string) {
  const elements: Control[] = [];
  const drawing = canvas();
  const createElement = (tag: string) => {
    const node = new Control();
    if (tag === 'canvas') Object.assign(node, drawing);
    elements.push(node);
    return node;
  };
  const doc = Object.assign(new EventTarget(), {
    getElementById: () => null, createElement, createElementNS: () => new Control(),
    body: new Control(), head: new Control(), documentElement: new Control(),
  });
  const define = vi.fn<FlowAPI['define']>();
  const replies: unknown[] = [];
  vi.stubGlobal('flow', {
    define,
    signal(value) { replies.push(structuredClone(value)); return true; },
  } satisfies FlowAPI);
  const raf = vi.fn<(cb: FrameRequestCallback) => void>();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('requestAnimationFrame', raf);
  vi.stubGlobal('Path2D', Curve);
  await pages[`../../../devices/fx-${name}/src/main.ts`]!();
  const [description, callbacks] = define.mock.calls[0]!;
  expect(description).toEqual({ profile: AUDIO_PROFILE, role: 'effect', name: `fx-${name}` });
  callbacks.open!({ profile: AUDIO_PROFILE, rate: 48000, capacity: 4, maxBytes: 65536, minor: 0 });
  const send = callbacks.signal!;
  send({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: 48000, blockFrames: 512, channels: 2, encoding: 'f32' });
  expect(replies.splice(0)).toMatchObject([{ type: 'hello', name: `fx-${name}`, transport: 'flow' }, { type: 'ready' }]);
  const tick = (now: number) => raf.mock.lastCall![0](now);
  return { elements, replies, send, process: callbacks.process, tick, traces: drawing.traces };
}

it('clamps a limiter drag, ignores motion after release, and resets to the default on double click', async () => {
  const { elements, replies, send } = await mount('limit');
  const input = elements.find((e) => e.dataset.param === 'input')!;
  input.pointer('pointerdown', 130);
  input.pointer('pointermove', 127);
  expect(replies.pop()).toMatchObject({ type: 'param', id: 'input', value: 0.8 });
  input.pointer('pointermove', -100);
  expect(replies.pop()).toEqual({ type: 'param', id: 'input', value: 24 });
  send({ type: 'state.set', state: { params: { input: 24 } } });
  input.pointer('pointerup', -100);
  input.pointer('pointermove', 200);
  expect(replies).toEqual([]);
  input.dispatchEvent(new Event('dblclick'));
  expect(replies).toEqual([{ type: 'param', id: 'input', value: 0 }]);
});

it('sends only changed SQUASH controls for a preset and preserves the individual band trims', async () => {
  const { elements, replies, send } = await mount('squash');
  const heavy = elements.find((e) => e.dataset.preset === 'HEAVY')!;
  send({ type: 'state.set', state: { params: { low: -4 } } });
  heavy.dispatchEvent(new Event('click'));
  expect(replies).toEqual([{ type: 'param', id: 'depth', value: 100 }, { type: 'param', id: 'time', value: 25 }]);
  send({ type: 'state.get', id: 'trim' });
  expect(replies.at(-1)).toMatchObject({ type: 'state', state: { params: { low: -4 } } });
});

it('plots a live cut centred on the resonant tone without moving the static EQ curve', async () => {
  const { send, process, tick, traces } = await mount('eq');
  tick(40);
  expect(traces).toHaveLength(1);
  const base = traces.pop()!.y;
  send({ type: 'state.set', state: { params: { p2_dyn: -12, p2_thr: -48 } } });
  const input = Float32Array.from({ length: 8192 }, (_, i) => 0.8 * Math.sin((2 * Math.PI * 800 * (i >> 1)) / 48000));
  const work = encodeAudioWork({ type: 'render', t0: 0, frames: 4096, events: [], bpm: 120, playing: true, input });
  process({ ...work, output: new Uint8Array(work.outputBytes) });
  tick(80);
  expect(traces).toHaveLength(2);
  expect(traces[1]!.y).toEqual(base);
  const dip = traces[0]!.y.map((y, i) => y - base[i]!);
  const peak = Math.max(...dip);
  expect(peak).toBeGreaterThan(0);
  // Canvas frequency points are log spaced over 20 Hz – 20 kHz.
  const centre = 20 * 1000 ** (dip.indexOf(peak) / (dip.length - 1));
  expect(centre).toBeGreaterThan(780);
  expect(centre).toBeLessThan(820);
});
