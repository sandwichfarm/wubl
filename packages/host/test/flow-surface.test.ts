import { afterEach, expect, it, vi } from 'vitest';
import type { FlowSurfaceInput } from '@wubl/protocol';
import { prepareFlowSurface } from '../src/flow-surface.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mount({ unavailable = false, fail = false, w = 320 } = {}) {
  const ctx = {
    beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), clearRect: vi.fn(),
    fill: vi.fn(), fillRect: vi.fn(), arc: vi.fn(), fillText: vi.fn(), setTransform: vi.fn(),
  };
  const rect = { left: 10, top: 20, width: 640, height: 240 };
  const canvas = Object.assign(new EventTarget(), {
    dataset: {}, style: {}, ownerDocument: { hidden: false }, setAttribute: vi.fn(),
    focus: vi.fn(), blur: vi.fn(), remove: vi.fn(), getBoundingClientRect: () => rect,
    getContext: () => unavailable ? null : ctx,
    setPointerCapture: vi.fn(), hasPointerCapture: vi.fn(() => true), releasePointerCapture: vi.fn(),
  });
  const doc = { createElement: (tag: string) => tag === 'canvas' ? canvas : {
    ownerDocument: doc, append() { if (fail) throw new Error('lost container'); },
  } };
  vi.stubGlobal('document', doc);
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => { frame = run; return 42; });
  vi.stubGlobal('cancelAnimationFrame', () => { frame = undefined; });
  let show: (visible: boolean) => void = () => { throw new Error('Not ready'); };
  const disconnect = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (v: { isIntersecting: boolean }[]) => void) {}
    observe() { show = isIntersecting => this.callback([{ isIntersecting }]); }
    disconnect = disconnect;
  });
  const input: FlowSurfaceInput['event'][] = [];
  const param = vi.fn();
  const view = prepareFlowSurface({
    container: document.createElement('div'), title: 'Acid', size: { w, h: 120 },
    params: [{ id: 'cutoff', min: 40, max: 8000 }, { id: 'reso', min: 0, max: 1 }],
    send: m => input.push(m.event), param,
  });
  function fire(type: string, extra: Record<string, unknown> = {}) {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { button: 0, pointerId: 7, isPrimary: true, clientX: 330, clientY: 80, ...extra });
    canvas.dispatchEvent(event);
    return event.defaultPrevented;
  }
  return {
    ...view, canvas, ctx, rect, input, param, fire, disconnect,
    show: (v = true) => show(v), tick: (now: number) => frame?.(now), scheduled: () => frame,
  };
}

const empty = { type: 'surface', draw: [] };
const edits = { type: 'surface', params: [{ id: 'cutoff', value: 100 }, { id: 'reso', value: 0.6 }] };

it('does no display work before Ready and spends one frame at the studio display rate', () => {
  const f = mount();
  expect(() => f.show()).toThrow('Not ready');
  f.start();
  f.tick(0);
  f.show();
  f.show();
  f.element.dataset.fps = '15';
  f.tick(1);
  f.tick(36);
  expect(f.input).toEqual([{ type: 'frame', width: 320, height: 120, time: 1 }]);
  expect(f.receive({ type: 'ready' })).toBe(false);
  expect(f.receive({ type: 'surface', draw: [
    { op: 'rect', color: '#0B0D08', x: 0, y: 0, w: 320, h: 120 },
    { op: 'path', color: '#C8F03CFF', width: 2, points: [0, 3, 10, 4, 20, 6] },
    { op: 'circle', color: '#C8F03C66', x: 310, y: 10, r: 4 },
    { op: 'text', color: '#EDEDF0', size: 12, text: '300 Hz', x: 8, y: 108 },
  ] })).toBe(true);
  expect(f.ctx.setTransform).toHaveBeenCalledWith(4, 0, 0, 4, 0, 0);
  expect(f.ctx.fillRect).toHaveBeenCalledWith(0, 0, 320, 120);
  expect(f.ctx.moveTo).toHaveBeenCalledWith(0, 3);
  expect(f.ctx.lineTo.mock.calls).toEqual([[10, 4], [20, 6]]);
  expect(f.ctx.stroke).toHaveBeenCalledOnce();
  expect(f.ctx.arc).toHaveBeenCalledWith(310, 10, 4, 0, Math.PI * 2);
  expect(f.ctx.fillText).toHaveBeenCalledWith('300 Hz', 8, 108);
  expect(() => f.receive(empty)).toThrow('Unsolicited');
  f.tick(43);
  expect(f.input).toHaveLength(1);
  f.tick(68);
  f.receive(empty);
  expect(f.ctx.setTransform).toHaveBeenCalledOnce();
  f.element.inert = true;
  f.tick(160);
  expect(f.input).toHaveLength(2);
  f.show(false);
  f.tick(180);
  expect(f.element.width).toBe(1);
  expect(f.element.tabIndex).toBe(-1);
  f.dispose();
  expect(f.disconnect).toHaveBeenCalledOnce();
  expect(f.canvas.remove).toHaveBeenCalledOnce();
});

it('scales a single captured pointer, coalesces moves and commits both controls in order', () => {
  const f = mount();
  f.start();
  f.show();
  f.fire('pointerdown', { button: 2 });
  f.fire('pointerdown');
  f.fire('pointerdown', { pointerId: 20 });
  f.fire('pointermove', { clientX: 210 });
  f.fire('pointermove', { clientY: 160 });
  f.fire('pointerup', { pointerId: 20 });
  expect(f.input).toHaveLength(1);
  expect(f.canvas.focus).toHaveBeenCalledOnce();
  f.tick(0);
  expect(f.input.slice(0, 2)).toEqual([
    { type: 'pointerdown', pointerId: 7, x: 160, y: 30, width: 320, height: 120 },
    { type: 'pointermove', pointerId: 7, x: 160, y: 70, width: 320, height: 120 },
  ]);
  f.receive(edits);
  expect(f.param.mock.calls).toEqual([['cutoff', 100], ['reso', 0.6]]);
  f.fire('pointermove', { clientY: -1e8 });
  f.fire('pointerup');
  expect(f.input.at(-2)).toMatchObject({ type: 'pointermove', y: -4096 });
  expect(f.input.at(-1)).toMatchObject({ type: 'pointerup' });
  f.receive(empty);
  f.receive(edits);
  expect(() => f.receive(edits)).toThrow('Unsolicited');
  expect(f.canvas.releasePointerCapture).toHaveBeenCalledWith(7);
  f.dispose();
  f.fire('pointerdown');
  expect(f.receive(empty)).toBe(false);
  expect(f.input).toHaveLength(5);
});

it('cancels a drag on blur, lost capture, export and disappearance without sending a stale move', () => {
  const f = mount();
  f.start();
  f.show();
  f.rect.width = 0;
  f.fire('pointerdown');
  expect(f.input).toHaveLength(0);
  f.rect.width = 300;
  for (const end of ['blur', 'pointercancel', 'lostpointercapture', 'export', 'hide']) {
    f.fire('pointerdown');
    f.fire('pointermove');
    if (end === 'export') {
      f.element.inert = true;
      f.tick(0);
      f.element.inert = false;
    } else if (end === 'hide') f.show(false);
    else f.fire(end);
  }
  expect(f.input.map(v => v.type)).toEqual(Array(5).fill(['pointerdown', 'pointercancel']).flat());
  f.dispose();
});

it('ignores callbacks, movement and pending changes after the surface disappears', () => {
  const f = mount();
  f.start();
  f.show();
  f.fire('pointermove');
  f.fire('pointerdown');
  f.fire('pointermove');
  f.tick(0);
  const queued = f.scheduled()!;
  f.canvas.hasPointerCapture.mockReturnValue(false);
  f.show(false);
  queued(60);
  expect(f.input.map(v => v.type)).toEqual(['pointerdown', 'pointermove', 'frame', 'pointercancel']);
  expect(f.canvas.releasePointerCapture).not.toHaveBeenCalled();
  f.receive(edits);
  f.receive(empty);
  expect(f.param).not.toHaveBeenCalled();
  expect(f.ctx.clearRect).not.toHaveBeenCalled();
  f.dispose();
  f.start();
  f.show();
  expect(f.scheduled()).toBeUndefined();
});

it('leaves encoder chords and global keys in Studio and validates the whole proposal before editing', () => {
  const f = mount();
  f.start();
  f.show();
  const key = (key: string, shiftKey = false) => f.fire('keydown', { key, shiftKey });
  expect(key('q')).toBe(false);
  expect(key('ArrowDown')).toBe(false);
  f.fire('keyup', { key: 'q' });
  expect(key(' ')).toBe(false);
  expect(key('ArrowRight', true)).toBe(true);
  expect(f.input).toEqual([{ type: 'keydown', key: 'ArrowRight', shift: true }]);
  const invalid = [{ id: 'other', value: 0 }, { id: 'reso', value: 1.01 }];
  for (const change of invalid) {
    expect(() => f.receive({ ...edits, params: [edits.params[0], change] })).toThrow('Invalid surface parameter');
  }
  expect(f.param).not.toHaveBeenCalled();
  f.tick(100);
  f.receive(empty);
  expect(() => f.receive(edits)).toThrow('Unsolicited');
  f.dispose();
});

it('stops a validated multi-parameter gesture immediately when the first edit disposes its surface', () => {
  const f = mount();
  f.start();
  f.show();
  f.fire('keydown', { key: 'ArrowRight' });
  f.param.mockImplementationOnce(f.dispose);
  expect(f.receive(edits)).toBe(true);
  expect(f.param).toHaveBeenCalledExactlyOnceWith('cutoff', 100);
});

it('bounds allocations before insertion and releases failed mounts', () => {
  expect(() => mount({ w: 2049 })).toThrow('dimensions');
  expect(() => mount({ unavailable: true })).toThrow('Canvas unavailable');
  expect(() => mount({ fail: true })).toThrow('lost container');
});
