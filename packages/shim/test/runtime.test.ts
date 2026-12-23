import { afterEach, expect, it, vi } from 'vitest';
import { WUBL_FLOW, type FlowHandle } from '@wubl/sdk';
import type { installWublRuntime } from '../src/index.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

function receive(port: MessagePort): Promise<{ type: string; id: string; payload?: unknown }> {
  return new Promise(resolve => { port.onmessage = event => resolve(event.data); });
}

const opening = { type: 'flow.opened', flowId: 'stereo', ...WUBL_FLOW };
const pull = { type: 'flow.pull', flowId: 'stereo', id: 'a', start: 512, length: 2, payload: null };
const samples = Float32Array.of(0.1250001, -0.75, 1 / 48000, 0);
const channel = () => vi.fn<(msg: { type: string }, target: string, ports: MessagePort[]) => void>();

async function runtime() {
  const postMessage = channel();
  vi.stubGlobal('window', { parent: { postMessage } });
  vi.stubGlobal('napplet', undefined);
  vi.stubGlobal('WublShim', undefined);
  await import('../src/prelude.ts');
  const { install } = Reflect.get(globalThis, 'WublShim') as { install: typeof installWublRuntime };
  const full = install();
  const [hello, target, ports] = postMessage.mock.calls[0]!;
  expect(hello.type).toBe('napplet.hello');
  expect(target).toBe('*');
  expect(Reflect.get(globalThis, 'napplet')).toBe(full);
  expect(ports).toHaveLength(1);
  return { postMessage, install, full, port: ports[0]! };
}

it('routes only active domains on one private port and moves stereo sample ownership', async () => {
  const { full, install, port, postMessage } = await runtime();
  const changed = vi.fn();
  const theme = full.theme!.onChanged(changed);
  const output = samples.slice();
  const stop = full.flow!.onOpened(flow => flow.onPull(({ id }) =>
    flow.reply(id, { pcm: output }, { transfer: [output.buffer] })));
  try {
    expect(Object.keys(install({ domains: ['flow', 'flow', 'inc', 'relay'] }))).toEqual(['flow']);
    const colors = { background: '#0A0A0C', text: '#EDEDF0', primary: '#3D7BFF' };
    port.postMessage({ type: 'theme.changed', theme: { colors } });
    port.postMessage(opening);
    const echo = receive(port);
    port.postMessage(pull);
    expect(await echo).toEqual({ type: 'flow.pull.result', flowId: 'stereo', id: 'a', payload: { pcm: samples } });
    expect(output.byteLength).toBe(0);
    expect(changed).not.toHaveBeenCalled();

    const restored = install();
    port.postMessage({ type: 'theme.changed', theme: { colors } });
    const request = receive(port);
    const pending = restored.resource!.info();
    const { type, id } = await request;
    expect(type).toBe('resource.info');
    const info = { schemes: [], maxBytes: 4096 };
    port.postMessage({ type: 'resource.info.result', id, info });
    await expect(pending).resolves.toEqual(info);
    expect(changed).toHaveBeenCalledExactlyOnceWith({ colors });
    expect(postMessage).toHaveBeenCalledOnce();
  } finally {
    stop();
    theme.close();
    port.close();
  }
});

it('translates a prior guest in its own realm and never emits a channel operation', async () => {
  const { full, port } = await runtime();
  const output = samples.slice();
  const sub = full.inc!.channel.onOpened(handle => {
    handle.emit({ type: 'hello', version: '0.1.0' });
    handle.on(() => {
      handle.emit({ type: 'block', t0: 512, frames: 2, pcm: output });
      output.fill(0);
    });
  });
  const result = receive(port);
  port.postMessage({ type: 'inc.channel.opened', channelId: 'x', peer: 'shell' });
  port.postMessage(opening);
  expect(await result).toEqual({
    type: 'flow.signal', flowId: 'stereo', payload: { type: 'hello', version: '0.1.0', transport: 'legacy' },
  });
  const reply = receive(port);
  port.postMessage({ ...pull, payload: { type: 'render', t0: 512, frames: 2 } });
  expect(await reply).toEqual({
    type: 'flow.pull.result', flowId: 'stereo', id: 'a',
    payload: { type: 'block', t0: 512, frames: 2, pcm: samples },
  });
  expect(output.byteLength).toBe(samples.byteLength);
  sub.close();
  port.close();
});

async function opened(port: MessagePort, onOpened: (listener: (handle: FlowHandle) => void) => () => void) {
  const handle = new Promise<FlowHandle>(resolve => onOpened(resolve));
  port.postMessage(opening);
  return handle;
}

it('rejects invalid transfers without detaching or consuming work, and retires revoked grants', async () => {
  const { full, install, port } = await runtime();
  const handle = await opened(port, full.flow!.onOpened);
  const requested = new Promise<void>(resolve => handle.onPull(() => resolve()));
  port.postMessage(pull);
  await requested;
  const bytes = samples.slice();
  const copy = samples.slice();
  const item = { bytes, view: bytes.subarray(2) };
  expect(() => handle.reply('a', item, { transfer: [copy.buffer] })).toThrow(TypeError);
  expect(() => handle.reply('a', item, { transfer: [bytes.buffer, bytes.buffer] })).toThrow(TypeError);
  expect(bytes).toEqual(samples);
  const response = receive(port);
  expect(handle.reply('a', item, { transfer: [bytes.buffer] })).toBe(true);
  const result = (await response).payload as typeof item;
  expect(result.bytes).toEqual(samples);
  expect(result.bytes.buffer).toBe(result.view.buffer);
  expect(handle.reply('a', copy, { transfer: [copy.buffer] })).toBe(false);
  const closed = vi.fn();
  handle.onClosed(closed);
  expect(install({ domains: [] }).inc).toBeUndefined();
  expect(closed).toHaveBeenCalledOnce();
  expect(handle.signal(copy, { transfer: [copy.buffer] })).toBe(false);
  expect(copy).toEqual(samples);
  port.close();
});

it('isolates network and signing records, invalid deliveries and replaced documents', async () => {
  const { full, install, port } = await runtime();
  const sent = vi.fn();
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  port.onmessage = event => sent(event.data);
  for (const invalid of [null, 1, {}, { type: 0 }, { type: 'keys.sign' }]) port.postMessage(invalid);
  const handle = await opened(port, full.flow!.onOpened);
  const payload = { type: 'keys.sign', url: 'https://example.invalid/' };
  const signal = new Promise<unknown>(resolve => handle.onSignal(resolve));
  port.postMessage({ type: 'flow.signal', flowId: 'stereo', payload });
  expect(await signal).toEqual(payload);
  expect(sent).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  const postMessage = channel();
  vi.stubGlobal('window', { parent: { postMessage } });
  const current = install();
  expect(handle.close()).toBe(false);
  const next = postMessage.mock.calls[0]![2][0]!;
  expect((await opened(next, current.flow!.onOpened)).flowId).toBe('stereo');
  port.close();
  next.close();
});

it('refuses sends before the private port exists', async () => {
  const { postFlow, postToShell } = await import('../src/boundary.ts');
  expect(postFlow({ type: 'flow.close', flowId: 'stale' })).toBe(false);
  expect(() => postToShell({ type: 'theme.get' })).toThrow(/No shell connection/);
});

function captureChannels() {
  const devices: MessagePort[] = [];
  vi.stubGlobal('MessageChannel', class extends MessageChannel {
    constructor() {
      super();
      devices.push(this.port1);
    }
  });
  return devices;
}

it.each([['close', 'revoked'], ['messageerror', 'failed']])('retires outstanding work on %s and isolates a replacement port', async (mode, reason) => {
  const devices = captureChannels();
  const { port, full, install, postMessage } = await runtime();
  const device = devices[0]!;
  const flow = await opened(port, full.flow!.onOpened);
  const pending = new Promise<void>(resolve => flow.onPull(() => resolve()));
  port.postMessage(pull);
  await pending;
  const closed = vi.fn();
  flow.onClosed(closed);
  if (mode === 'close') {
    const observed = new Promise<void>(resolve => device.addEventListener('close', () => resolve()));
    port.close();
    await observed;
  } else {
    device.dispatchEvent(new MessageEvent('messageerror'));
  }
  expect(closed).not.toHaveBeenCalled();
  const fresh = install();
  const next = postMessage.mock.calls[1]![2][0]!;
  const output = samples.slice();
  expect(flow.reply(pull.id, output, { transfer: [output.buffer] })).toBe(false);
  expect(output.byteLength).toBe(samples.byteLength);
  expect(flow.signal(null)).toBe(false);
  device.dispatchEvent(new MessageEvent('messageerror'));
  const replacement = await opened(next, fresh.flow!.onOpened);
  expect(closed).toHaveBeenCalledExactlyOnceWith(reason);
  const late = vi.fn();
  flow.onClosed(late);
  expect(late).toHaveBeenCalledExactlyOnceWith(reason);
  const sent = receive(next);
  expect(replacement.signal(null)).toBe(true);
  expect(await sent).toMatchObject({ type: 'flow.signal' });
  next.close();
  port.close();
});

it('preserves the terminal reason received before a decoding error', async () => {
  const devices = captureChannels();
  const { port, full } = await runtime();
  const flow = await opened(port, full.flow!.onOpened);
  const closed = vi.fn();
  flow.onClosed(closed);
  const ended = new Promise<string>(resolve => flow.onClosed(resolve));
  port.postMessage({ type: 'flow.closed', flowId: opening.flowId, reason: 'overloaded' });
  await expect(ended).resolves.toBe('overloaded');
  devices[0]!.dispatchEvent(new MessageEvent('messageerror'));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(closed).toHaveBeenCalledExactlyOnceWith('overloaded');
  expect(flow.signal(null)).toBe(false);
  port.close();
});

it('preserves revocation at the queue limit and accepts a fresh processor after draining', async () => {
  const devices = captureChannels();
  const { port, full } = await runtime();
  const handle = await opened(port, full.flow!.onOpened);
  const closed = vi.fn();
  const signal = vi.fn();
  handle.onClosed(closed);
  handle.onSignal(signal);
  const rejected = receive(port);
  // Hold a complete burst in one task, before the first guest callback runs.
  const deliver = (data: object) => devices[0]!.dispatchEvent(new MessageEvent('message', { data }));
  for (let i = 0; i < 1024; i++) deliver({ type: 'flow.signal', flowId: opening.flowId, payload: i });
  deliver({ type: 'flow.closed', flowId: opening.flowId, reason: 'revoked' });
  deliver({ ...opening, flowId: 'excess' });
  deliver({ ...pull, flowId: 'excess' });
  expect(closed).not.toHaveBeenCalled();
  await expect(rejected).resolves.toEqual({ type: 'flow.close', flowId: 'excess' });
  expect(closed).toHaveBeenCalledExactlyOnceWith('revoked');
  expect(signal).not.toHaveBeenCalled();
  const next = new Promise<FlowHandle>(resolve => full.flow!.onOpened(resolve));
  port.postMessage({ ...opening, flowId: 'fresh' });
  const received = receive(port);
  expect((await next).signal('ready')).toBe(true);
  await expect(received).resolves.toEqual({ type: 'flow.signal', flowId: 'fresh', payload: 'ready' });
  port.close();
});

it('keeps an explicit close queued before a decoding error', async () => {
  const devices = captureChannels();
  const { port, full } = await runtime();
  const handle = await opened(port, full.flow!.onOpened);
  const signal = vi.fn();
  const closed = vi.fn();
  handle.onSignal(signal);
  handle.onClosed(closed);
  const ended = new Promise<string>(resolve => handle.onClosed(resolve));
  const device = devices[0]!;
  device.dispatchEvent(new MessageEvent('message', { data: { type: 'flow.signal', flowId: opening.flowId, payload: 0 } }));
  device.dispatchEvent(new MessageEvent('message', { data: { type: 'flow.closed', flowId: opening.flowId, reason: 'overloaded' } }));
  device.dispatchEvent(new MessageEvent('messageerror'));
  expect(closed).not.toHaveBeenCalled();
  await expect(ended).resolves.toBe('overloaded');
  expect(signal).not.toHaveBeenCalled();
  expect(closed).toHaveBeenCalledExactlyOnceWith('overloaded');
  port.close();
});

it('drops queued work and tolerates a transport loss without the processor domain', async () => {
  const devices = captureChannels();
  const { port, full, install, postMessage } = await runtime();
  const received = vi.fn();
  full.flow!.onOpened(received);
  const device = devices[0]!;
  device.dispatchEvent(new MessageEvent('message', { data: opening }));
  device.dispatchEvent(new MessageEvent('messageerror'));
  const themeOnly = install({ domains: ['theme'] });
  expect(themeOnly.flow).toBeUndefined();
  devices[1]!.dispatchEvent(new MessageEvent('messageerror'));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(received).not.toHaveBeenCalled();
  postMessage.mock.calls[1]![2][0]!.close();
  port.close();
});

it('drops queued messages after document replacement', async () => {
  const { connect } = await import('../src/boundary.ts');
  const first = channel();
  const second = channel();
  const holds: Array<() => void> = [];
  const receive = vi.fn();
  const onFlow = vi.fn();
  vi.stubGlobal('window', { parent: { postMessage: first } });
  const timer = globalThis.setTimeout;
  vi.stubGlobal('setTimeout', (callback: () => void) => holds.push(callback));
  const disconnected = vi.fn();
  connect(receive, onFlow, disconnected);
  vi.stubGlobal('setTimeout', timer);
  const old = first.mock.calls[0]![2][0]!;
  old.postMessage({ type: 'theme.changed' });
  await new Promise<void>(resolve => {
    onFlow.mockImplementationOnce(resolve);
    old.postMessage(opening);
  });
  vi.stubGlobal('window', { parent: { postMessage: second } });
  connect(receive, onFlow, disconnected);
  expect(holds).toHaveLength(1);
  holds[0]!();
  expect(receive).not.toHaveBeenCalled();
  old.close();
  second.mock.calls[0]![2][0]!.close();
});

it('ignores a flow opening while that domain is absent', async () => {
  const { install, port } = await runtime();
  const restricted = install({ domains: ['theme'] });
  const changed = new Promise<unknown>(resolve => restricted.theme!.onChanged(resolve));
  port.postMessage(opening);
  port.postMessage({ type: 'theme.changed', theme: { colors: {} } });
  await changed;
  const opened = vi.fn();
  const unregister = install().flow!.onOpened(opened);
  expect(opened).not.toHaveBeenCalled();
  unregister();
  port.close();
});
