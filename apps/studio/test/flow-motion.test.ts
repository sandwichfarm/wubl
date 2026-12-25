import { afterEach, expect, it, vi } from 'vitest';
import type { FlowMotionInput } from '@wubl/protocol';
import { FlowMotion } from '../src/audio/flow-motion.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

class Sensor extends Event {
  constructor(type: string, values: object) {
    super(type);
    Object.assign(this, values);
  }
}

class Control {
  dataset = {};
  open = false;
  textContent = '';
  children: Control[] = [];
  fail = false;
  setAttribute = vi.fn();
  remove = vi.fn();
  handlers = new Map<string, (event: { isTrusted: boolean; stopPropagation(): void }) => void>();
  addEventListener(name: string, callback: (event: { isTrusted: boolean; stopPropagation(): void }) => void) {
    this.handlers.set(name, callback);
  }
  emit(name: string, isTrusted = true) {
    const stopPropagation = vi.fn();
    this.handlers.get(name)?.({ isTrusted, stopPropagation });
    return stopPropagation;
  }
  append(...children: Control[]) { this.children = children; }
  showModal() {
    if (this.fail) throw new Error('dialog unavailable');
    this.open = true;
  }
  close() { this.open = false; }
  get allow() { return this.children[3]!; }
  get cancel() { return this.children[2]!; }
}

function target() {
  const box = { width: 320, height: 120, left: 40, top: 20, right: 360, bottom: 140 };
  const frame = Object.assign(document.createElement('iframe'), {
    isConnected: true, inert: false, getBoundingClientRect: () => box,
  });
  const received: FlowMotionInput[] = [];
  const handle = {
    protocol: 'flow' as const, projection: 'iframe' as const, frame,
    send(value: FlowMotionInput) { received.push(value); },
  };
  return { handle, box, received };
}

function fixture() {
  vi.useFakeTimers();
  const ask = vi.fn<() => Promise<string>>().mockResolvedValue('granted');
  class Orientation extends Sensor { static requestPermission = ask; }
  const doc = Object.assign(new EventTarget(), {
    hidden: false, body: new Control(), createElement: () => new Control(),
  });
  const win = Object.assign(new EventTarget(), {
    DeviceOrientationEvent: Orientation, DeviceMotionEvent: Sensor, innerWidth: 844, innerHeight: 390,
  });
  const screen = { orientation: { angle: 90 as number | undefined } };
  const nav = { platform: 'Linux', userAgent: 'test', maxTouchPoints: 1 };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
  vi.stubGlobal('DeviceOrientationEvent', Orientation);
  vi.stubGlobal('DeviceMotionEvent', Sensor);
  vi.stubGlobal('screen', screen);
  vi.stubGlobal('navigator', nav);
  const disconnect = vi.fn();
  let hide: () => void;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      hide = () => callback([{ isIntersecting: false }]);
    }
    observe = vi.fn();
    disconnect = disconnect;
  });
  const { handle, box, received } = target();
  const clock = { frame: 512 as number | null };
  const motion = new FlowMotion(() => clock.frame);
  const orient = (beta = 20, gamma = 3, absolute = false) => {
    const name = absolute ? 'deviceorientationabsolute' : 'deviceorientation';
    win.dispatchEvent(new Orientation(name, { beta, gamma }));
  };
  const gravity = (x: number, y: number, z: number) => {
    win.dispatchEvent(new Sensor('devicemotion', { accelerationIncludingGravity: { x, y, z } }));
  };
  const prompt = () => doc.body.children[0]!;
  async function allow() {
    motion.request(handle, true);
    prompt().allow.emit('click');
    await vi.advanceTimersByTimeAsync(0);
  }
  function advance(ms = 40) {
    clock.frame = clock.frame! + 2048;
    vi.advanceTimersByTime(ms);
  }
  return {
    motion, handle, box, received, prompt, allow, doc, win, screen, nav, clock,
    ask, gravity, orient, advance, hide: () => hide(), disconnect,
  };
}

it('only the host consent button prompts the OS and a refusal leaves no listeners', async () => {
  const f = fixture();
  f.motion.request(f.handle, true);
  const dialog = f.prompt();
  expect(dialog.open).toBe(true);
  expect(dialog.emit('keydown')).toHaveBeenCalledOnce();
  f.motion.request(f.handle, true);
  expect(f.prompt()).toBe(dialog);
  dialog.allow.emit('click', false);
  expect(f.ask).not.toHaveBeenCalled();
  dialog.cancel.emit('click');
  expect(dialog.remove).toHaveBeenCalled();
  expect(f.received).toEqual([{ type: 'motion', status: 'off' }]);
  f.ask.mockResolvedValueOnce('denied');
  await f.allow();
  f.orient();
  expect(f.received.at(-1)).toEqual({ type: 'motion', status: 'denied' });
  f.ask.mockRejectedValueOnce(new Error('permission unavailable'));
  await f.allow();
  expect(f.received.at(-1)?.status).toBe('denied');
  await f.allow();
  expect(f.received.at(-1)?.status).toBe('on');
  f.motion.request(f.handle, false);
  f.orient();
  expect(f.received.at(-1)?.status).toBe('off');
});

it('bounds tilt precision, event rate and source precedence without forwarding raw acceleration', async () => {
  const f = fixture();
  await f.allow();
  f.win.dispatchEvent(new Event('deviceorientation'));
  f.gravity(0, 0, 0);
  f.gravity(NaN, 10, 4);
  f.orient(185);
  f.orient(10, NaN);
  expect(f.received).toHaveLength(1);
  f.gravity(0, 0, 9.2);
  expect(f.received.at(-1)).toEqual({ type: 'motion', status: 'sample', frame: 512, beta: 0, gamma: -0, angle: 90 });
  f.orient();
  f.advance();
  f.orient(21.148, -40.08);
  expect(f.received.at(-1)).toMatchObject({ status: 'sample', frame: 2560, beta: 21.25, gamma: -40 });
  f.advance();
  f.orient(90, 0, true);
  f.gravity(1, 1, 1);
  expect(f.received).toHaveLength(3);
  f.advance(300);
  f.orient(90, 0, true);
  expect(f.received.at(-1)).toMatchObject({ beta: 90, gamma: 0 });
  f.advance(300);
  f.nav.platform = 'MacIntel';
  f.nav.maxTouchPoints = 5;
  f.gravity(-1, -1, -1);
  expect(f.received.at(-1)).toMatchObject({ beta: 45, gamma: -35.25 });
  f.motion.close(f.handle);
});

it('works with either sensor alone and declines malformed browser permission methods', async () => {
  const f = fixture();
  Reflect.set(f.win.DeviceOrientationEvent, 'requestPermission', null);
  await f.allow();
  expect(f.received.at(-1)?.status).toBe('denied');
  Reflect.deleteProperty(f.win, 'DeviceOrientationEvent');
  vi.stubGlobal('DeviceOrientationEvent', undefined);
  await f.allow();
  f.gravity(0, 0, 9.2);
  expect(f.received.at(-1)).toMatchObject({ status: 'sample', frame: 512 });
  f.motion.close(f.handle);
  Reflect.deleteProperty(f.win, 'DeviceMotionEvent');
  vi.stubGlobal('DeviceMotionEvent', undefined);
  Reflect.set(f.win, 'DeviceOrientationEvent', Sensor);
  vi.stubGlobal('DeviceOrientationEvent', Sensor);
  await f.allow();
  f.advance();
  f.orient();
  expect(f.received.at(-1)).toMatchObject({ status: 'sample', frame: 2560, beta: 20 });
  f.motion.close(f.handle);
});

it.each([
  [0, 844, 390, 90], [90, 390, 844, 0], [270, 844, 390, 270], [0, 390, 844, 0],
  [undefined, 844, 390, 90], [180, 390, 844, 180], [-90, 844, 390, 270],
])('follows screen angle %s in a %s × %s window', async (reported, width, height, angle) => {
  const f = fixture();
  f.screen.orientation.angle = reported;
  f.win.innerWidth = width!;
  f.win.innerHeight = height!;
  await f.allow();
  f.orient();
  expect(f.received.at(-1)).toMatchObject({ angle });
  f.motion.close(f.handle);
});

it('ties each recent recording timestamp to the intended handle and consumes it once', async () => {
  const f = fixture();
  const other = target();
  await f.allow();
  f.orient();
  const record = (value: unknown) => f.motion.recordedFrame(f.handle, value);
  expect(f.motion.recordedFrame(other.handle, 512)).toBeUndefined();
  expect(record('512')).toBeUndefined();
  expect(record(513)).toBeUndefined();
  expect(record(512)).toBe(512);
  expect(record(512)).toBeUndefined();
  vi.advanceTimersByTime(40);
  f.orient();
  expect(f.received).toHaveLength(2);
  for (let i = 0; i < 36; i++) {
    f.advance();
    f.orient();
  }
  expect(record(2560)).toBeUndefined();
  expect(record(f.clock.frame! - 2048)).toBe(f.clock.frame! - 2048);
  vi.advanceTimersByTime(1100);
  expect(record(f.clock.frame)).toBeUndefined();
  f.motion.request(other.handle, true);
  expect(f.received.at(-1)?.status).toBe('off');
  f.motion.close(other.handle);
});

it('does not trust guest identifiers, background frames or offline playback', () => {
  const f = fixture();
  f.motion.request({ ...f.handle, protocol: 'napplet' }, true);
  f.motion.request({ ...f.handle, projection: 'wasm' }, true);
  expect(f.received).toHaveLength(0);
  f.box.right = -5;
  f.motion.request(f.handle, true);
  f.box.right = 300;
  f.clock.frame = null;
  f.motion.request(f.handle, true);
  expect(f.received.map(x => x.status)).toEqual(['off', 'off']);
  expect(f.ask).not.toHaveBeenCalled();
});

it('revokes an unanswered grant, a hidden tab, a covered surface and an export in progress', async () => {
  const f = fixture();
  f.ask.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve('granted'), 50)));
  await f.allow();
  f.motion.close(f.handle);
  await vi.advanceTimersByTimeAsync(55);
  expect(f.received).toHaveLength(0);
  await f.allow();
  f.hide();
  f.hide();
  await f.allow();
  f.doc.hidden = true;
  f.doc.dispatchEvent(new Event('visibilitychange'));
  f.doc.hidden = false;
  await f.allow();
  f.clock.frame = null;
  f.orient();
  expect(f.received.map(m => m.status)).toEqual(['on', 'off', 'on', 'off', 'on', 'off']);
  expect(f.disconnect).toHaveBeenCalledTimes(4);
});

it('checks visibility again when a delayed browser permission resolves', async () => {
  const f = fixture();
  const decision = Promise.withResolvers<string>();
  f.ask.mockReturnValueOnce(decision.promise);
  await f.allow();
  f.doc.dispatchEvent(new Event('visibilitychange'));
  expect(f.received).toHaveLength(0);
  f.box.right = -5;
  decision.resolve('granted');
  await vi.advanceTimersByTimeAsync(0);
  f.orient();
  expect(f.received).toEqual([{ type: 'motion', status: 'off' }]);
});

it('fails closed without sensors, an available dialog, or any valid reading', async () => {
  const f = fixture();
  vi.spyOn(f.doc, 'createElement').mockReturnValueOnce(Object.assign(new Control(), { fail: true }));
  f.motion.request(f.handle, true);
  await f.allow();
  vi.advanceTimersByTime(3001);
  Reflect.deleteProperty(f.win, 'DeviceOrientationEvent');
  Reflect.deleteProperty(f.win, 'DeviceMotionEvent');
  f.motion.request(f.handle, true);
  expect(f.received.map(x => x.status)).toEqual(['unavailable', 'on', 'unavailable', 'unavailable']);
});
