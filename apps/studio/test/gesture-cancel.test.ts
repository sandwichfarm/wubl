import { afterEach, expect, it, vi } from 'vitest';
import { blankFrame, CC } from '../src/push/protocol.ts';
import type { Store } from '../src/state.svelte.ts';
import { dragGesture, dragJustEnded } from '../src/ui/gesture.ts';
import { blockLiveAction, liveControl } from '../src/ui/live-control.ts';
import { liveKey, PAD, PushInput } from '../src/ui/push-input.svelte.ts';
import { retainedPointer } from '../src/ui/retained-pointer.ts';

class Control extends EventTarget {
  readonly attributes = new Set<string>();
  onpointermove: (() => void) | null = vi.fn();
  onpointerup: (() => void) | null = vi.fn();
  pointer?: number;
  setPointerCapture(id: number) { this.pointer = id; }
  hasPointerCapture(id: number) { return this.pointer === id; }
  releasePointerCapture = vi.fn(() => { this.pointer = undefined; });
  hasAttribute(name: string) { return this.attributes.has(name); }
  closest(selector: string) { return selector === '[data-live-blocked]' ? this : null; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 90, height: 50 }; }
}

class Pointer extends Event {
  readonly button = 0;
  readonly buttons = 1;
  readonly clientY = 8;
  constructor(type: string, readonly init: { pointerId: number; x?: number }) { super(type); }
  get pointerId() { return this.init.pointerId; }
  get clientX() { return this.init.x ?? 2; }
}

class Key extends Event {
  constructor(readonly key: string, type = 'keydown') { super(type, { cancelable: true }); }
}

function controlStore(fields: Partial<Store>): Store {
  return fields as Store;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('cancels the captured drag before hiding its view and suppresses the delayed click on release', () => {
  const view = retainedPointer();
  const surface = new EventTarget();
  const card = new Control();
  const store = controlStore({ dragView: null });
  const apply = vi.fn();
  const cancel = vi.fn();
  const dataset: Record<string, string> = {};
  const time = vi.spyOn(performance, 'now').mockReturnValue(2000);
  vi.stubGlobal('HTMLElement', Control);
  vi.stubGlobal('PointerEvent', Pointer);
  vi.stubGlobal('window', surface);
  vi.stubGlobal('document', { documentElement: { dataset }, elementFromPoint: () => card });
  surface.addEventListener('pointercancel', cancel);
  card.addEventListener('pointerdown', e => {
    view.down(e as PointerEvent);
    dragGesture(store, e as PointerEvent, {
      ghost: { label: 'Bass', color: 'blue' },
      resolve: () => ({ label: 'Keys', apply }),
    });
  });
  card.dispatchEvent(new Pointer('pointerdown', { pointerId: 7 }));
  surface.dispatchEvent(new Pointer('pointermove', { pointerId: 7, x: 16 }));
  expect(store.dragView?.tip).toContain('Keys');
  expect(dataset.drag).toBe('move');
  // The pointer is stationary while the copy modifier changes.
  expect(surface.dispatchEvent(new Key('Alt'))).toBe(false);
  expect(store.dragView?.copy).toBe(true);
  expect(dataset.drag).toBe('copy');
  expect(surface.dispatchEvent(new Key('Alt', 'keyup'))).toBe(false);
  expect(store.dragView?.copy).toBe(false);
  expect(dataset.drag).toBe('move');
  view.up(new Pointer('pointerup', { pointerId: 9 }) as never);
  view.cancel();
  view.cancel();
  expect(cancel).toHaveBeenCalledOnce();
  expect(card.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
  expect(card.onpointermove).toBeNull();
  expect(card.onpointerup).toBeNull();
  expect(store.dragView).toBeNull();
  expect(dataset.drag).toBeUndefined();
  time.mockReturnValue(3000);
  expect(dragJustEnded()).toBe(false);
  surface.dispatchEvent(new Pointer('pointerup', { pointerId: 7 }));
  expect(dragJustEnded()).toBe(true);
  expect(apply).not.toHaveBeenCalled();
});

it('lets a control release capture itself during cancellation', () => {
  const view = retainedPointer();
  const card = new Control();
  const surface = new EventTarget();
  vi.stubGlobal('window', surface);
  vi.stubGlobal('HTMLElement', Control);
  vi.stubGlobal('PointerEvent', Pointer);
  card.setPointerCapture(3);
  card.addEventListener('pointerdown', event => view.down(event as PointerEvent));
  surface.addEventListener('pointercancel', () => card.releasePointerCapture());
  card.dispatchEvent(new Pointer('pointerdown', { pointerId: 3 }));
  view.cancel();
  expect(card.releasePointerCapture).toHaveBeenCalledOnce();
});

it('keeps editing available during a render while blocking keyboard launches on the current cell', () => {
  vi.stubGlobal('Element', Control);
  vi.stubGlobal('KeyboardEvent', Key);
  vi.stubGlobal('MouseEvent', Pointer);
  const target = new Control();
  const renderBlocks = vi.fn(() => true);
  const store = controlStore({ liveRender: true, renderBlocks });
  expect(liveControl(store)).toMatchObject({ 'aria-disabled': true, 'aria-describedby': 'render-reason' });
  expect(liveControl(store, 'Edit', false)).toEqual({ title: 'Edit' });
  target.attributes.add('data-live-editable');
  const launch = vi.fn();
  target.addEventListener('keydown', event => blockLiveAction(store, event as KeyboardEvent));
  target.addEventListener('keydown', launch);
  expect(target.dispatchEvent(new Key('Enter'))).toBe(false);
  expect(launch).not.toHaveBeenCalled();
  expect(target.dispatchEvent(new Key('ArrowRight'))).toBe(true);
  target.attributes.add('data-drop-cell');
  expect(target.dispatchEvent(new Key(' '))).toBe(true);
  expect(renderBlocks).toHaveBeenCalledOnce();
  expect(launch).toHaveBeenCalledTimes(2);
});

it('cancels a Push button and its latched modifier without sending a normal button-up command', () => {
  vi.stubGlobal('$state', <T>(value: T) => value);
  const push = { handle: vi.fn(), cancelButton: vi.fn() };
  const input = new PushInput({ push, velocity: 0.8 } as never, false);
  const frame = { ...blankFrame(), livePads: [56], liveButtons: [CC.stop] };
  expect(liveKey(frame, PAD + 36)).toBe(true);
  expect(liveKey(frame, CC.stop)).toBe(true);
  input.right(CC.shift);
  expect(input.press(new Pointer('pointerdown', { pointerId: 1 }) as never, CC.stop)).toBe(true);
  input.lift(new Pointer('pointercancel', { pointerId: 2 }) as never, CC.stop);
  expect(input.pressed(CC.stop)).toBe(true);
  input.lift(new Pointer('pointercancel', { pointerId: 1 }) as never, CC.stop);
  expect(push.cancelButton.mock.calls.flat()).toEqual([CC.stop, CC.shift]);
  expect(push.handle.mock.calls.flat()).toEqual([[0xb0, CC.shift, 127], [0xb0, CC.stop, 127]]);
  expect(input.pressed(CC.stop)).toBe(false);
  expect(input.held).toEqual({});
  expect(input.latch).toBeNull();
});
