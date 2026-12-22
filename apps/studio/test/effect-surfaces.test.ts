import { afterEach, expect, it, vi } from 'vitest';
import { PROTOCOL_VERSION, type DeviceToShell, type ShellToDevice } from '@wubl/protocol';
import { sine } from '../src/bench/driver.ts';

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
  const replies: DeviceToShell[] = [];
  const endpoint = {
    emit: (payload: DeviceToShell) => replies.push(payload),
    on: vi.fn<(deliver: (event: { payload: ShellToDevice }) => void) => void>(), onClosed: vi.fn(),
  };
  const onOpened = (accept: (h: typeof endpoint) => void) => { accept(endpoint); return { close: vi.fn() }; };
  const raf = vi.fn<(cb: FrameRequestCallback) => void>();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('napplet', { inc: { channel: { onOpened } } });
  vi.stubGlobal('requestAnimationFrame', raf);
  vi.stubGlobal('Path2D', Curve);
  await pages[`../../../devices/fx-${name}/src/main.ts`]!();
  const send = (payload: ShellToDevice) => endpoint.on.mock.calls[0]![0]({ payload });
  send({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: 48000, blockFrames: 512, channels: 2, encoding: 'f32' });
  expect(replies.splice(0)).toMatchObject([{ type: 'hello', name: `fx-${name}` }, { type: 'ready' }]);
  const tick = (now: number) => raf.mock.lastCall![0](now);
  return { elements, replies, send, tick, traces: drawing.traces };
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
  const { send, tick, traces } = await mount('eq');
  tick(40);
  expect(traces).toHaveLength(1);
  const base = traces.pop()!.y;
  send({ type: 'state.set', state: { params: { p2_dyn: -12, p2_thr: -48 } } });
  const input = sine(4096, 800, 0.8);
  send({ type: 'render', t0: 0, frames: 4096, events: [], bpm: 120, playing: true, input });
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
