import { afterEach, expect, it, vi } from 'vitest';
import type { Store } from '../src/state.svelte.ts';
import { startSurfacePlacement } from '../src/ui/surface-placement.ts';

afterEach(() => { vi.unstubAllGlobals(); });

function fixture() {
  let next: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { next = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const frame = { style: { left: '', transform: '' }, inert: false };
  const rect = vi.fn(() => ({ left: 20, top: 0, width: 100, height: 100 }));
  const slots = () => new Map([['synth', { el: { getBoundingClientRect: rect }, z: 5 }]]);
  const store = {
    devices: [{ instanceId: 'synth' }], performance: { fps: 15 },
    activeSurfaces: slots(), overlay: 0, finder: false, help: false,
    studio: { frameOf: () => frame, deviceInfo: () => ({ hello: { surface: { w: 100, h: 100 } } }), exporting: false },
  };
  const stop = startSurfacePlacement(store as unknown as Store);
  const tick = (ms: number) => next(ms);
  tick(100);
  return { tick, stop, frame, store, slots, rect };
}

it('moves the playing iframe on the next frame when a card replaces the inspector at 15 fps', () => {
  const { tick, stop, frame, store, slots, rect } = fixture();
  expect(frame.style.left).toBe('20px');
  rect.mockReturnValue({ left: 300, top: 0, width: 100, height: 100 });
  store.activeSurfaces = slots();
  tick(116);
  expect(frame.style.left).toBe('300px');
  tick(133);
  tick(150);
  expect(rect).toHaveBeenCalledTimes(2);
  // A slot switch must not postpone the regular geometry update.
  tick(167);
  expect(rect).toHaveBeenCalledTimes(3);
  stop();
  expect(frame.style.left).toBe('-20000px');
});

it('blocks input immediately across overlays and export transitions even at 15 fps', () => {
  const { tick, stop, frame, store } = fixture();
  store.overlay++;
  tick(116);
  expect(frame.style.left).toBe('-20000px');
  store.overlay--;
  tick(133);
  expect(frame.style.left).toBe('20px');
  store.studio.exporting = true;
  tick(150);
  expect(frame.inert).toBe(true);
  store.studio.exporting = false;
  tick(158);
  expect(frame.inert).toBe(false);
  stop();
});

it('updates the drawing rate of a compiled surface even when the slot geometry has not changed', () => {
  const { tick, stop, frame, store } = fixture();
  const dataset = { flowSurface: '', fps: '' };
  Object.assign(frame, { dataset });
  tick(167);
  expect(dataset.fps).toBe('15');
  store.performance.fps = 60;
  tick(234);
  expect(dataset.fps).toBe('60');
  expect(frame.style.left).toBe('20px');
  stop();
});
