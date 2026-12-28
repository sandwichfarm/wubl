import { fixture } from './device-binding.ts';
import { configure, FlowPeer, hash, hello, identity, render, until } from './flow-peer.ts';
import { expect, it, vi } from 'vitest';
import { mountIframe } from '@sandwichfarm/flow/iframe';
import { mountWasm } from '@sandwichfarm/flow/wasm';
import type { FrameBinding } from '@sandwichfarm/flow/types';
import { DeviceHost, sha256Hex } from '../src/index.ts';
import { registerDevice, type Pending } from '../src/device-registration.ts';
import { mountLegacyFrame } from '../src/legacy-supervision.ts';
import { prepareFlowSurface } from '../src/flow-surface.ts';
import { RuntimeDeviceClient } from '../src/runtime-device-flows.ts';

vi.mock('../src/flow-surface.ts', () => ({ prepareFlowSurface: vi.fn() }));
vi.mock('../src/legacy-supervision.ts', () => ({ mountLegacyFrame: vi.fn() }));

function historicalFrame(signal: unknown = hello) {
  const guest = new FlowPeer({ signal });
  vi.mocked(mountLegacyFrame).mockResolvedValueOnce(guest.iframe);
  return guest;
}

function createHost() { return new DeviceHost(document.createElement('main')); }

function delayMount() {
  let resolve!: (binding: FrameBinding) => void, reject!: (error: Error) => void;
  const pending = new Promise<FrameBinding>((ok, fail) => { resolve = ok; reject = fail; });
  vi.mocked(mountIframe).mockReturnValueOnce(pending);
  return { resolve, reject };
}

it('never accepts a presentation report before a complete registration', async () => {
  const report = vi.fn();
  const registration = registerDevice({
    windowId: 'w', options: { title: 'Tone' }, hash, pending: new Map(), report,
    install: vi.fn(), close: vi.fn(),
    prepare(events) {
      events.report({ type: 'param', id: 'volume', value: 0.4 });
      throw new Error('incomplete registration');
    },
  });
  await expect(registration).rejects.toThrow('incomplete registration');
  expect(report).not.toHaveBeenCalled();
});

it('keeps an accepted registration when a late startup exception races completion', async () => {
  const pending = new Map<string, Pending>();
  const dispose = vi.fn(), close = vi.fn();
  const handle = { instanceId: 'w', hash, send: vi.fn(), onMessage: vi.fn(), onClosed: vi.fn(), close };
  const install = vi.fn(() => handle);
  const accepted = await registerDevice({
    windowId: 'w', options: { title: 'Tone' }, hash, pending, install, close, report: vi.fn(),
    prepare: () => ({
      protocol: 'flow', projection: 'iframe', dispose,
      start() {
        pending.get('w')!.resolve('session');
        throw Error('after binding');
      },
    }),
  });
  expect(accepted).toBe(handle);
  expect(install).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ channelId: 'session' }));
  expect(pending.size).toBe(0);
  expect(dispose).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

it('refuses missing pins, conflicting projections and unknown selectors before launch', async () => {
  const host = createHost();
  const options = { title: 'Tone' };
  const flow = { ...options, protocol: 'flow' } as const;
  await expect(host.mount('a', 'text', flow)).rejects.toThrow('digest');
  await expect(host.mount('b', 'text', { ...flow, hash, applicationPin: 'b'.repeat(64) })).rejects.toThrow('mismatch');
  await expect(host.mount('c', new Uint8Array(), options)).rejects.toThrow('binding');
  await expect(host.mount('d', 'text', { ...options, applicationPin: hash })).rejects.toThrow('binding');
  const malformed = Reflect.apply(host.mount, host, ['e', 'text', { ...options, protocol: 'FLOW' }]);
  await expect(malformed).rejects.toThrow('unsupported device protocol');
  expect(mountLegacyFrame).not.toHaveBeenCalled();
  expect(mountWasm).not.toHaveBeenCalled();
  expect(mountIframe).not.toHaveBeenCalled();
  host.dispose();
});

it('denies privileged historical controls without verified bytes and explicit playback', async () => {
  const host = createHost(), html = '<title>torus</title>';
  const pin = await sha256Hex(html);
  const options = { title: 'torus', protocol: 'napplet', hash: pin, interactive: true, legacyInteractivePin: pin } as const;
  const reason = 'invalid historical interaction pin';
  await expect(host.mount('a', html + ' ', options)).rejects.toThrow(reason);
  await expect(host.mount('b', html, { ...options, hash })).rejects.toThrow(reason);
  await expect(host.mount('c', html, { ...options, interactive: false })).rejects.toThrow(reason);
  await expect(host.mount('d', html, { ...options, protocol: 'flow' })).rejects.toThrow(reason);
  await expect(host.mount('signed', html, { ...options, dTag: '' })).rejects.toThrow(reason);
  expect(mountLegacyFrame).not.toHaveBeenCalled();
  historicalFrame();
  const claimed = await host.mount('e', html, { title: 'torus', interactive: true });
  expect(claimed.hash).toBe(pin);
  historicalFrame();
  const quarantine = await host.mount('f', html, { ...options, callerTimed: true });
  expect(mountLegacyFrame).toHaveBeenCalledTimes(2);
  for (const [request] of vi.mocked(mountLegacyFrame).mock.calls) {
    expect(request).toMatchObject({ html, hash: pin, interactive: false });
    expect(request).not.toHaveProperty('applicationPin');
  }
  for (const handle of [claimed, quarantine]) {
    expect(handle.frame?.allow).toBeFalsy();
    expect(handle.frame?.dataset.interactive).toBeUndefined();
  }
  host.dispose();
});

it('keeps both frame selectors on private FLOW ports outside the runtime bridge', async () => {
  const host = createHost();
  const peer = new FlowPeer({ signal: hello });
  const handle = await peer.mount(host, { rate: 44100, interactive: true, callerTimed: true, applicationPin: hash });
  expect(handle).toMatchObject({ instanceId: 'instance', protocol: 'flow', projection: 'iframe', hash });
  expect(peer.messages[0]?.meta).toMatchObject({ profile: identity.profile, rate: 44100, capacity: 256 });
  expect(handle.frame).toBe(peer.frame);
  expect(handle.surface).toBe(peer.frame);
  expect(peer.frame.dataset).toEqual({ instance: 'instance', interactive: 'true' });
  expect(peer.frame.hidden).toBe(true);
  expect(mountIframe).toHaveBeenCalledWith(expect.objectContaining({ applicationPin: hash, digest: hash }));
  expect(mountLegacyFrame).not.toHaveBeenCalled();
  const announce = (source: unknown) => window.dispatchEvent(Object.assign(new Event('message'), { source }));
  announce(peer.frame.contentWindow);
  expect(host['bridge'].handleMessage).not.toHaveBeenCalled();
  const old = historicalFrame();
  const historical = await host.mount('old', '<title>Tone</title>', { title: 'Tone' });
  expect(old.native).toBe(true);
  expect(old.messages[0]?.meta).toMatchObject({ profile: identity.profile, carrier: 'native', capacity: 256 });
  expect(historical.protocol).toBe('napplet');
  expect(historical.frame).toBe(old.frame);
  announce(historical.frame?.contentWindow);
  historical.close();
  announce(historical.frame?.contentWindow);
  expect(host['bridge'].handleMessage).not.toHaveBeenCalled();
  expect(old.dispose).toHaveBeenCalledOnce();
  const inbox = vi.fn(), closed = vi.fn();
  handle.onMessage(inbox);
  handle.onClosed(closed);
  expect(inbox).toHaveBeenCalledExactlyOnceWith(hello);
  vi.mocked(mountIframe).mock.calls[0]![0].onRevoked('frame navigation');
  expect(closed).toHaveBeenCalledExactlyOnceWith('frame navigation');
  expect(() => handle.send(render)).toThrow('closed');
  handle.close();
  expect(peer.dispose).toHaveBeenCalledOnce();
  host.dispose();
});

it('attributes a legacy hello only to a marked guest on the historical binding', async () => {
  const host = createHost(), html = '<title>Tone</title>';
  const marked = { ...hello, legacy: true };
  historicalFrame(marked);
  const adapted = await host.mount('adapted', html, { title: 'Tone' });
  historicalFrame();
  const direct = await host.mount('direct', html, { title: 'Tone' });
  const modern = await new FlowPeer({ signal: marked }).mount(host);
  const received = vi.fn();
  for (const handle of [adapted, direct, modern]) handle.onMessage(received);
  expect(received.mock.calls.flat()).toEqual([
    expect.objectContaining({ type: 'hello', transport: 'legacy' }),
    expect.objectContaining({ type: 'hello', transport: 'flow' }),
    expect.objectContaining({ type: 'hello', transport: 'flow' }),
  ]);
  host.dispose();
});

it('uses only the selected binding when two instances have the same artifact digest', async () => {
  const host = createHost();
  const old = historicalFrame();
  const html = '<title>Tone</title>', digest = await sha256Hex(html);
  const legacy = await host.mount('same', html, { title: 'Tone', hash: digest });
  const peer = new FlowPeer();
  const standalone = await peer.mountReady(host, { interactive: true, hash: digest });
  expect(mountLegacyFrame).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ html, hash: digest }));
  expect(mountIframe).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ html, digest }));
  expect(old.messages[0]?.generation).not.toBe(peer.messages[0]?.generation);
  expect(standalone.frame?.dataset.interactive).toBeUndefined();
  expect(legacy.hash).toBe(standalone.hash);
  expect(legacy.protocol).toBe('napplet');
  legacy.close();
  expect(old.dispose).toHaveBeenCalledOnce();
  standalone.send(render);
  await peer.expectWork(1);
  host.dispose();
  host.dispose();
  expect(peer.dispose).toHaveBeenCalledOnce();
  expect(fixture.destroy).toHaveBeenCalledOnce();
  await expect(peer.mount(host)).rejects.toThrow('disposed');
});

it('keeps a compiled processor headless without a declared surface or in quarantine', async () => {
  const host = createHost();
  const first = await new FlowPeer({ wasm: true }).mount(host);
  const second = await new FlowPeer({ wasm: true, ready: { ...hello, surface: { w: 1, h: 1 } } })
    .mount(host, { callerTimed: true });
  expect(first.frame).toBeUndefined();
  expect(second.surface).toBeUndefined();
  expect(prepareFlowSurface).not.toHaveBeenCalled();
  expect(mountIframe).not.toHaveBeenCalled();
  expect(mountWasm).toHaveBeenCalledTimes(2);
  host.dispose();
});

function renderer() {
  const view = {
    element: Object.assign(document.createElement('canvas'), { dataset: {} }), start: vi.fn(), dispose: vi.fn(),
    receive: vi.fn((_value: unknown) => false),
  };
  vi.mocked(prepareFlowSurface).mockReturnValueOnce(view);
  return view;
}

const drawing = { ...hello, surface: { w: 200, h: 70 } };

it('routes compiled controls in both directions and starts presentation after ready', async () => {
  const host = createHost(), view = renderer();
  const peer = new FlowPeer({ wasm: true, ready: drawing });
  const handle = await peer.mount(host);
  const { param, send } = vi.mocked(prepareFlowSurface).mock.calls[0]![0];
  const inbox = vi.fn(), closed = vi.fn();
  handle.onMessage(inbox);
  handle.onClosed(closed);
  expect(handle.surface).toBe(view.element);
  expect(view.start).not.toHaveBeenCalled();
  handle.send(configure);
  peer.signal({ type: 'ready' });
  await until(() => expect(view.start).toHaveBeenCalledOnce());
  const frame = { type: 'surface', event: { type: 'frame', width: 200, height: 70, time: 12 } } as const;
  send(frame);
  await until(() => expect(peer.controls[1]?.meta).toEqual(frame));
  view.receive.mockReturnValueOnce(true);
  peer.signal({ type: 'surface', draw: [] });
  await until(() => expect(view.receive).toHaveBeenCalledWith({ type: 'surface', draw: [] }));
  expect(inbox).toHaveBeenCalledTimes(2);
  param('volume', 0.6);
  expect(inbox).toHaveBeenLastCalledWith({ type: 'param', id: 'volume', value: 0.6 });
  view.receive.mockImplementationOnce(() => { throw new Error('surface failed'); });
  peer.signal({ type: 'surface', draw: [] });
  await until(() => expect(closed).toHaveBeenCalledExactlyOnceWith('surface failed'));
  send(frame);
  expect(view.dispose).toHaveBeenCalledOnce();
  expect(peer.dispose).toHaveBeenCalledOnce();
  host.dispose();
});

it('closes the route when a presentation request cannot be encoded', async () => {
  const host = createHost();
  renderer();
  const handle = await new FlowPeer({ wasm: true, ready: drawing }).mount(host);
  const closed = vi.fn();
  handle.onClosed(closed);
  const { send } = vi.mocked(prepareFlowSurface).mock.calls[0]![0];
  send({ type: 'surface', event: { type: 'frame', time: NaN, width: 1, height: 1 } });
  expect(closed).toHaveBeenCalledWith(expect.stringContaining('surface event'));
  host.dispose();
});

it.each([
  [{ descriptor: { ...identity, profile: 'image/1' } }, 'profile'],
  [{ descriptor: { ...identity, role: 'effect' } }, 'description mismatch'],
  [{ signal: { ...hello, name: 'other' } }, 'inconsistent'],
  [{ signal: { type: 'ready' } }, 'missing processor'],
  [{ ready: { ...hello, encodings: ['i16b64'] } }, 'encoding'],
] as const)('fails an inconsistent compiled declaration %o', async (options, reason) => {
  const host = createHost();
  const peer = new FlowPeer({ ...options, wasm: true });
  await expect(peer.mount(host)).rejects.toThrow(reason);
  expect(peer.dispose).toHaveBeenCalledOnce();
  expect(host['routes'].size).toBe(0);
  expect(host['pending'].size).toBe(0);
  host.dispose();
});

it('releases a binding which finishes after the host has shut down', async () => {
  const host = createHost();
  const peer = new FlowPeer();
  const delayed = delayMount();
  const result = host.mount('a', 'text', { title: 'Tone', protocol: 'flow', hash });
  host.dispose();
  delayed.resolve(peer.iframe);
  await expect(result).rejects.toThrow('disposed');
  await until(() => expect(peer.dispose).toHaveBeenCalledOnce());
  expect(peer.messages).toEqual([]);
});

it('handles a revoked, silent or invalid endpoint during the introduction', async () => {
  const host = createHost();
  const first = new FlowPeer({ silent: true });
  const result = first.mount(host);
  vi.mocked(mountIframe).mock.calls[0]![0].onRevoked('withdrawn');
  await expect(result).rejects.toThrow('withdrawn');
  const silent = new FlowPeer({ silent: true });
  await expect(silent.mount(host, { timeoutMs: 40 })).rejects.toThrow('did not start');
  expect(silent.dispose).toHaveBeenCalledOnce();
  const invalid = new FlowPeer();
  await expect(invalid.mount(host, { rate: -1 })).rejects.toThrow('negotiation');
  expect(invalid.dispose).toHaveBeenCalledOnce();
  expect(host['pending'].size).toBe(0);
  host.dispose();
});

it('does not send an endpoint into a disconnected runtime', () => {
  const peer = new FlowPeer();
  const client = new RuntimeDeviceClient(peer.pair.port1, vi.fn(), vi.fn());
  peer.pair.port1.dispatchEvent(new MessageEvent('messageerror'));
  expect(() => client.bindFlow({
    windowId: 'w', channel: 'c', generation: 1, rate: 44100, port: peer.pair.port2,
  })).toThrow('runtime unavailable');
  client.dispose();
});

it('preserves a synchronous Open transfer failure and leaves no registration behind', async () => {
  const host = createHost(), peer = new FlowPeer();
  vi.spyOn(peer.pair.port1, 'postMessage').mockImplementationOnce(() => { throw Error('unusable'); });
  await expect(peer.mount(host)).rejects.toThrow('port-error');
  expect(host['local']['streams'].size).toBe(0);
  expect(peer.dispose).toHaveBeenCalledOnce();
  host.dispose();
});

it('retires a stale worker offer arriving before the new binding exists', async () => {
  const host = createHost(), peer = new FlowPeer();
  const pending = peer.mount(host);
  const close = vi.spyOn(host['flows'], 'close');
  host['receive']({ t: 'opened', channel: 'stale', windowId: 'dev-instance-1' });
  expect(close).toHaveBeenCalledExactlyOnceWith('stale');
  const handle = await pending;
  expect(handle.surface).toBe(peer.frame);
  host.dispose();
});

it('validates the private worker introduction before allocating a compiled presentation', async () => {
  const host = createHost();
  const handle = await new FlowPeer({ wasm: true }).mount(host);
  const closed = vi.fn();
  handle.onClosed(closed);
  const channel = host['handles'].get(handle)!.channelId;
  host['receive']({ t: 'message', channel, payload: { ...hello, surface: { w: 70 } } });
  expect(prepareFlowSurface).not.toHaveBeenCalled();
  expect(closed).toHaveBeenCalledExactlyOnceWith('bad surface');
  host.dispose();
});

it('binds distinct signed identifiers to identical bytes without disclosing either on the port', async () => {
  const host = createHost();
  const first = new FlowPeer(), second = new FlowPeer();
  const [a, b] = await Promise.all([first.mountReady(host, { dTag: '' }), second.mountReady(host, { dTag: 'signed-other' })]);
  expect(a).toMatchObject({ dTag: '', hash, protocol: 'flow' });
  expect(b).toMatchObject({ dTag: 'signed-other', hash, protocol: 'flow' });
  expect(first.messages[0]?.meta).toEqual(second.messages[0]?.meta);
  expect(second.messages[0]?.meta).not.toHaveProperty('dTag');
  const route = host['handles'].get(a)!;
  expect(Object.isFrozen(route.identity)).toBe(true);
  a.close();
  expect(host['routes'].has(route.channelId)).toBe(false);
  b.send(render);
  await second.expectWork(1);
  host.dispose();
});

it('cancels admission while the projection owns startup but leaves an accepted device intact', async () => {
  const host = createHost(), controller = new AbortController();
  const options = { title: 'Tone', hash, protocol: 'flow', signal: controller.signal } as const;
  const delayed = delayMount();
  const result = host.mount('one', 'text', options);
  const signal = vi.mocked(mountIframe).mock.calls[0]![0].signal;
  controller.abort();
  expect(signal?.aborted).toBe(true);
  delayed.reject(new DOMException('aborted by host', 'AbortError'));
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  await expect(host.mount('two', 'text', options)).rejects.toMatchObject({ name: 'AbortError' });
  expect(mountIframe).toHaveBeenCalledOnce();
  const live = new AbortController(), peer = new FlowPeer();
  const handle = await peer.mountReady(host, { signal: live.signal });
  live.abort();
  handle.send(render);
  await peer.expectWork(1);
  host.dispose();
});

it('withdraws a queued Wasm allocation as soon as the host is disposed', async () => {
  const host = createHost(), peer = new FlowPeer({ wasm: true });
  const result = peer.mount(host);
  const signal = vi.mocked(mountWasm).mock.calls[0]![0].signal;
  host.dispose();
  expect(signal?.aborted).toBe(true);
  await expect(result).rejects.toThrow('disposed');
  await until(() => expect(peer.dispose).toHaveBeenCalledOnce());
});
