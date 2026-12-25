import { afterEach, expect, it, vi } from 'vitest';
import { deviceFlow } from '../../../tests/fixtures/device-flow.ts';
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

// Exercise the real SDK's flow discovery, rendering and surface plumbing.
function shell() {
  const { connect } = deviceFlow();
  const root = { style:{ cssText:'' } }, append = vi.fn();
  const doc = Object.assign(new EventTarget(), {
    getElementById: () => null,
    documentElement: { style:{} },
    body: { style:{}, append },
    createElement: () => root,
  });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', doc);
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

it('renders through the first open flow and keeps the surface synchronized with scheduled events', () => {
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
  const flow = connect('first');
  expect(flow.replies[0]).toMatchObject({ type:'hello', name:'Keys', transport:'flow', surface:instrument.surface });
  const extra = connect('duplicate');
  expect(extra.handle.close).toHaveBeenCalledOnce();
  expect(extra.handle.onPull).not.toHaveBeenCalled();
  expect(extra.replies).toEqual([]);

  flow.send(configure);
  api.setParam('level', 0.75);
  expect(flow.replies.slice(1)).toEqual([{ type:'ready' }, { type:'param', id:'level', value:0.75 }]);
  expect(api.view().params.level).toBe(0.25);
  flow.pull({ id:'a', start:0, length:4, payload:{ type:'render', t0:0, frames:4, bpm:120, playing:true, events:[
    { kind:'on', t:1, note:64, vel:1 }, { kind:'param', t:2, id:'level', value:0.75 },
  ] } });
  flow.pull({ id:'b', start:4, length:4, payload:{ type:'render', t0:4, frames:4, bpm:120, playing:true, events:[{ kind:'off', t:4, note:64 }] } });
  expect(flow.replies.slice(3)).toMatchObject([
    { type:'block', t0:0, pcm:Float32Array.of(0,0,0.25,0.25,0.75,0.75,0.75,0.75) },
    { type:'block', t0:4, pcm:new Float32Array(8) },
  ]);
  expect(flow.handle.reply.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
  for (const [, block, options] of flow.handle.reply.mock.calls) {
    const { pcm } = block as { pcm: Float32Array };
    expect(options?.transfer).toEqual([pcm.buffer]);
    expect(pcm.buffer.byteLength).toBe(0);
  }
  expect(api.view().params.level).toBe(0.75);
  expect(api.view().activity.has(64)).toBe(true);
});

it('uses the replacement flow for surface edits and keeps capture replies correlated by id', () => {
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
  const flow = connect('prepared');
  await vi.advanceTimersByTimeAsync(200);
  expect(flow.replies).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  resolve();
  await prepare;
  expect(flow.replies).toEqual([expect.objectContaining({ type:'hello', name:'Keys' })]);
});

it('reports a single initialization fault if preparation fails', async () => {
  const { connect } = shell();
  const prepare = Promise.reject(Error('sample decode failed'));
  runDevice(instrument, { prepare });
  const flow = connect('failed');
  await Promise.resolve();
  expect(flow.replies).toEqual([{ type:'fault', message:'Device initialization failed' }]);
});

it('rejects invalid intervals, untimed controls and render signals without changing processor state', () => {
  const { connect } = shell();
  runDevice(instrument);
  const { handle, send, pull, replies } = connect('validation');
  const payload = { type: 'render', t0: 0, frames: 1, events: [{ kind: 'on', t: 0, note: 60, vel: 1 }] };
  pull({ id: 'early', start: 0, length: 1, payload });
  send(configure);
  send(payload);
  send(null);
  send({ t0: 0 });
  for (const [start, length] of [[-1, 1], [1.5, 1], [0, 0], [0, 1.5], [0, 8193], [Number.MAX_SAFE_INTEGER, 1]] as const) {
    pull({ id: start + '/' + length, start, length, payload: { ...payload, t0: start, frames: length } });
  }
  pull({ id: 'wrong-type', start: 0, length: 1, payload: configure });
  pull({ id: 'wrong-time', start: 1, length: 1, payload });
  pull({ id: 'wrong-length', start: 0, length: 2, payload });
  expect(handle.fail).toHaveBeenCalledTimes(10);
  expect(handle.reply).not.toHaveBeenCalled();
  pull({ id: 'good', start: 0, length: 1, payload: { ...payload, events: [] } });
  expect(handle.reply).toHaveBeenCalledOnce();
  expect(replies.at(-1)).toMatchObject({ type: 'block', pcm: new Float32Array(2) });
});

it('carries old encodings as strings without a transfer list, preserving id and state correlation', () => {
  const { connect } = shell();
  runDevice(instrument);
  const { handle, send, pull } = connect('old');
  send({ ...configure, encoding: 'i16b64' });
  pull({ id: 'base64', start: 7, length: 2, payload: { type: 'render', t0: 7, frames: 2 } });
  expect(handle.reply).toHaveBeenCalledExactlyOnceWith('base64', expect.objectContaining({
    type: 'block', t0: 7, frames: 2, pcm: 'AAAAAAAAAAA=',
  }), undefined);
  expect(handle.signal).toHaveBeenCalledTimes(2);
});

it('separates a render failure from control traffic and recovers after configuration', () => {
  const { connect } = shell();
  let first = true;
  runDevice({ ...instrument, create() {
    if (!first) return { render(out) { out.fill(0.125); } };
    first = false;
    return { render() { throw Error('oscillator fault'); } };
  } });
  const { handle, send, pull, replies } = connect('retry');
  const request = { start: 2, length: 1, payload: { type: 'render', t0: 2, frames: 1 } };
  send(configure);
  pull({ ...request, id: 'error' });
  expect(handle.fail).toHaveBeenCalledExactlyOnceWith('error', 'Device returned no block');
  expect(replies.at(-1)).toEqual({ type: 'fault', message: 'oscillator fault' });
  send(configure);
  pull({ ...request, id: 'retry' });
  expect(replies.at(-1)).toMatchObject({ type: 'block', pcm: Float32Array.of(0.125, 0.125) });
});

it('cannot send a second hello from an abandoned preparation after the flow is replaced', async () => {
  const { connect } = shell();
  const prepare = Promise.resolve();
  runDevice(instrument, { prepare });
  const first = connect('first');
  first.disconnect();
  const next = connect('next');
  await prepare;
  expect(first.replies).toEqual([]);
  expect(next.replies).toEqual([expect.objectContaining({ type: 'hello', transport: 'flow' })]);
});

it('retains the f32 buffer when a result cannot be handed off and fails that pull only', () => {
  const { connect } = shell();
  runDevice(instrument);
  const { handle, send, pull } = connect('refused');
  send(configure);
  handle.reply.mockReturnValueOnce(false);
  pull({ id: 'refused', start: 0, length: 1, payload: { type: 'render', t0: 0, frames: 1 } });
  expect(handle.reply.mock.calls[0]![2]!.transfer![0]!.byteLength).toBe(8);
  expect(handle.fail).toHaveBeenCalledExactlyOnceWith('refused', 'Device returned no block');
});

it('retires cancellations without replying to a stale id or suppressing a later render', () => {
  const { connect } = shell();
  const cancel = vi.fn<(id: string) => void>();
  runDevice({ ...instrument, create() { return { render() { cancel('aborted'); } }; } });
  const session = connect('cancel');
  cancel.mockImplementation(session.cancel);
  session.send(configure);
  const request = { start: 1, length: 1, payload: { type: 'render', t0: 1, frames: 1 } };
  session.pull({ ...request, id: 'aborted' });
  session.pull({ ...request, id: 'valid' });
  expect(session.handle.fail).not.toHaveBeenCalled();
  expect(session.handle.reply.mock.calls.map(([id]) => id)).toEqual(['valid']);
});

it('does not deliver a preparation rejection to a disconnected or unrelated instance', async () => {
  const { connect } = shell();
  runDevice(instrument, { prepare: Promise.reject(Error('cancelled')) });
  const flow = connect('abandoned');
  flow.disconnect();
  await Promise.resolve();
  expect(flow.replies).toEqual([]);
});
