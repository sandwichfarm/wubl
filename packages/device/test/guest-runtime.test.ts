import { afterEach, expect, it, vi } from 'vitest';
import type { ChannelHandle } from '@wubl/sdk';
import { PROTOCOL_VERSION, runDevice, type DeviceDefinition, type SurfaceApi } from '../src/index.ts';

const instrument: DeviceDefinition = {
  name: 'Keys', role: 'instrument',
  params: [{ id:'level', name:'LEVEL', min:0, max:1, default:0.25 }],
  pages: [{ name:'MAIN', params:['level'] }],
  surface: { w:320, h:120 },
  create() {
    let level = 0, held = false;
    return {
      noteOn() { held = true; },
      noteOff() { held = false; },
      param(_id, value) { level = value; },
      render(out, offset, frames) {
        if (held) out.fill(level, offset * 2, (offset + frames) * 2);
      },
    };
  },
};

const configure = { type:'configure', protocol:PROTOCOL_VERSION, sampleRate:48000, blockFrames:4, channels:2, encoding:'f32' };

// Exercise the real SDK's channel discovery with an in-memory NAP-INC endpoint.
// The sender takes a synchronous snapshot just like a frame's MessagePort.
function shell() {
  const onOpened = vi.fn<(accept: (handle: ChannelHandle) => void) => { close(): void }>(() => ({ close:vi.fn() }));
  const root = { style:{ cssText:'' } }, append = vi.fn();
  const doc = Object.assign(new EventTarget(), {
    getElementById: () => null,
    documentElement: { style:{} },
    body: { style:{}, append },
    createElement: () => root,
  });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('napplet', { inc:{ channel:{ onOpened } } });
  vi.stubGlobal('document', doc);
  const connect = (id: string) => {
    const replies: unknown[] = [];
    const on = vi.fn<ChannelHandle['on']>(() => ({ close:vi.fn() }));
    const onClosed = vi.fn<ChannelHandle['onClosed']>(() => ({ close:vi.fn() }));
    const close = vi.fn();
    const peer = 'shell';
    onOpened.mock.calls[0]![0]({ id, peer, on, onClosed, close, emit: payload => replies.push(structuredClone(payload)) });
    return {
      replies, close, on,
      send(payload: unknown) { on.mock.calls[0]![0]({ channelId:id, sender:peer, payload }); },
      disconnect() { onClosed.mock.calls[0]![0]({ channelId:id, reason:'replaced' }); },
    };
  };
  return { connect, doc, root, append };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('exposes the runtime SDK to a module with no bundler', async () => {
  vi.stubGlobal('wubl', undefined);
  await import('../src/global.ts');
  expect(Reflect.get(globalThis, 'wubl')).toMatchObject({ runDevice, PROTOCOL_VERSION });
});

it('renders through the first open channel and keeps the surface synchronized with scheduled events', () => {
  const { connect, doc, root, append } = shell();
  const surface = vi.fn<(element: HTMLElement, api: SurfaceApi) => void>();
  runDevice(instrument, { surface });
  expect(append).toHaveBeenCalledExactlyOnceWith(root);
  expect(surface).toHaveBeenCalledExactlyOnceWith(root, expect.any(Object));
  expect(root.style.cssText).toContain('width:320px;height:120px');
  for (const type of ['contextmenu', 'dragstart']) {
    const event = new Event(type, { cancelable:true });
    doc.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  }

  const api = surface.mock.calls[0]![1];
  const channel = connect('first');
  expect(channel.replies[0]).toMatchObject({ type:'hello', name:'Keys', surface:instrument.surface });
  const extra = connect('duplicate');
  expect(extra.close).toHaveBeenCalledOnce();
  expect(extra.on).not.toHaveBeenCalled();
  expect(extra.replies).toEqual([]);

  channel.send(configure);
  api.setParam('level', 0.75);
  expect(channel.replies.slice(1)).toEqual([{ type:'ready' }, { type:'param', id:'level', value:0.75 }]);
  expect(api.view().params.level).toBe(0.25);
  channel.send({ type:'render', t0:0, frames:4, bpm:120, playing:true, events:[
    { kind:'on', t:1, note:64, vel:1 }, { kind:'param', t:2, id:'level', value:0.75 },
  ] });
  channel.send({ type:'render', t0:4, frames:4, bpm:120, playing:true, events:[{ kind:'off', t:4, note:64 }] });
  expect(channel.replies.slice(3)).toMatchObject([
    { type:'block', t0:0, pcm:Float32Array.of(0,0,0.25,0.25,0.75,0.75,0.75,0.75) },
    { type:'block', t0:4, pcm:new Float32Array(8) },
  ]);
  expect(api.view().params.level).toBe(0.75);
  expect(api.view().activity.has(64)).toBe(true);
});

it('uses the replacement channel for surface edits and keeps capture replies correlated by id', () => {
  const { connect } = shell();
  const surface = vi.fn<(element: HTMLElement, api: SurfaceApi) => void>();
  const capture = vi.fn(() => ({ bank:'personal', slot:3 }));
  runDevice(instrument, { capture, surface });
  const api = surface.mock.calls[0]![1];
  const first = connect('first');
  first.disconnect();
  api.gesture({ pad:2 });
  api.saveState('disconnected');
  api.setParam('level', 0.7);
  const next = connect('replacement');
  next.send({ type:'capture' });
  next.send({ type:'capture', id:'take-7' });
  api.gesture({ pad:5 });
  api.saveState('custom preset');
  expect(capture).toHaveBeenCalledOnce();
  expect(first.replies).toHaveLength(1);
  expect(next.replies).toEqual([
    expect.objectContaining({ type:'hello' }),
    { type:'state', id:'take-7', state:{ bank:'personal', slot:3 } },
    { type:'state', id:'gesture', state:{ pad:5 } },
    { type:'state', id:'surface', state:'custom preset' },
  ]);
});

it('waits for preparation before hello without leaving the shell fallback timer armed', async () => {
  vi.useFakeTimers();
  const { connect } = shell();
  let resolve!: () => void;
  const prepare = new Promise<void>(ready => { resolve = ready; });
  runDevice(instrument, { prepare, shellTimeoutMs:100 });
  const channel = connect('prepared');
  await vi.advanceTimersByTimeAsync(200);
  expect(channel.replies).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  resolve();
  await prepare;
  expect(channel.replies).toEqual([expect.objectContaining({ type:'hello', name:'Keys' })]);
});

it('reports a single initialization fault if preparation fails', async () => {
  const { connect } = shell();
  const prepare = Promise.reject(Error('sample decode failed'));
  runDevice(instrument, { prepare });
  const channel = connect('failed');
  await Promise.resolve();
  expect(channel.replies).toEqual([{ type:'fault', message:'Device initialization failed' }]);
});
