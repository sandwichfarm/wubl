import { afterEach, expect, it, vi } from 'vitest';
import { FlowFullscreen } from '../src/audio/flow-fullscreen.ts';

afterEach(() => vi.unstubAllGlobals());

function fullscreenFixture() {
  const doc = Object.assign(new EventTarget(), {
    fullscreenEnabled: true,
    fullscreenElement: null as HTMLElement | null,
    activeElement: null as HTMLElement | null,
    createElement: () => ({}), hidden: false,
    exitFullscreen: vi.fn(async () => show(null)),
  });
  const activation = { isActive: true };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { userActivation: activation });
  vi.stubGlobal('window', { innerWidth: 1024, innerHeight: 640 });
  function show(next: HTMLElement | null) {
    doc.fullscreenElement = next;
    doc.dispatchEvent(new Event('fullscreenchange'));
  }
  const enter = vi.fn(async () => show(frame));
  const frame = Object.assign(document.createElement('iframe'), {
    isConnected: true, requestFullscreen: enter,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 900, height: 600, bottom: 600, right: 900 }),
  });
  doc.activeElement = frame;
  const handle = { frame, protocol: 'flow' as const, projection: 'iframe' as const, send: vi.fn() };
  const host = new FlowFullscreen();
  return { handle, frame, doc, activation, host, enter, show };
}

it('only the attached visible and focused frame can use fresh browser activation', () => {
  const { handle, frame, doc, activation, host, enter, show } = fullscreenFixture();
  host.attach({ ...handle, protocol: 'napplet' });
  host.request(handle, true);
  expect(handle.send).not.toHaveBeenCalled();
  host.attach(handle);
  host.attach(handle);
  expect(handle.send.mock.calls).toEqual([[{ type: 'fullscreen', available: true, active: false }]]);
  activation.isActive = false;
  host.request(handle, true);
  activation.isActive = true;
  doc.activeElement = null;
  host.request(handle, true);
  doc.activeElement = frame;
  frame.inert = true;
  host.request(handle, true);
  frame.inert = false;
  show(document.createElement('section'));
  host.request(handle, true);
  host.request(handle, false);
  expect(enter).not.toHaveBeenCalled();
  expect(doc.exitFullscreen).not.toHaveBeenCalled();
  show(null);
  host.request(handle, true);
  expect(enter).toHaveBeenCalledWith({ navigationUI: 'hide' });
  expect(handle.send).toHaveBeenLastCalledWith({ type: 'fullscreen', available: true, active: true });
  host.request(handle, false);
  expect(doc.exitFullscreen).toHaveBeenCalledOnce();
  host.close(handle);
  host.close(handle);
  handle.send.mockClear();
  show(frame);
  host.request(handle, false);
  expect(handle.send).not.toHaveBeenCalled();
  expect(doc.exitFullscreen).toHaveBeenCalledOnce();
});

it('matches prefixed fullscreen APIs and exits on module teardown', () => {
  const { handle, frame, doc, host, enter } = fullscreenFixture();
  const exit = doc.exitFullscreen;
  Object.assign(frame, { webkitRequestFullscreen: enter });
  Object.assign(doc, { webkitFullscreenEnabled: true, webkitExitFullscreen: exit });
  Reflect.deleteProperty(frame, 'requestFullscreen');
  Reflect.deleteProperty(doc, 'exitFullscreen');
  host.attach(handle);
  host.request(handle, true);
  expect(enter).toHaveBeenCalledOnce();
  host.close(handle);
  expect(exit).toHaveBeenCalledOnce();
});

it('reports a refusal, ignores late failures and never grants authority through a missing API', async () => {
  const { handle, host, activation, doc, enter, show, frame } = fullscreenFixture();
  host.attach(handle);
  enter.mockRejectedValue(new Error('user denied'));
  host.request(handle, true);
  await vi.waitFor(() => expect(handle.send).toHaveBeenCalledTimes(2));
  expect(handle.send).toHaveBeenLastCalledWith({ type: 'fullscreen', available: true, active: false });
  host.request(handle, true);
  show(frame);
  doc.exitFullscreen.mockRejectedValue(new Error('document inactive'));
  host.close(handle);
  await Promise.resolve();
  await Promise.resolve();
  expect(handle.send).toHaveBeenCalledTimes(3);
  activation.isActive = true;
  vi.stubGlobal('navigator', {});
  show(null);
  host.attach(handle);
  expect(handle.send).toHaveBeenLastCalledWith({ type: 'fullscreen', available: false, active: false });
  host.request(handle, true);
  expect(enter).toHaveBeenCalledTimes(2);
  host.close(handle);
});
