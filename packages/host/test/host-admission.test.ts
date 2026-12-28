import { createBridge, fixture } from './device-binding.ts';
import { configure, FlowPeer, hash, hello, render, until } from './flow-peer.ts';
import { start } from './sink-placement.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { mountIframe } from '@sandwichfarm/flow/iframe';
import type { FrameBinding } from '@sandwichfarm/flow/types';
import { DeviceHost } from '../src/index.ts';

let current: DeviceHost | undefined;

function makeHost(options?: ConstructorParameters<typeof DeviceHost>[1]) {
  const host = new DeviceHost(document.createElement('main'), options);
  current = host;
  return host;
}

afterEach(() => {
  current?.dispose();
  current = undefined;
});

it('offers no signer, relays, network, guest domain or window service to a processor', async () => {
  const host = makeHost();
  const api = host['adapter'];
  expect(createBridge).toHaveBeenCalledWith(api);
  expect(api.capabilities.resolveEnvironment()).toEqual({ domains: [], services: [] });
  expect(api).not.toHaveProperty('services');
  expect(api).not.toHaveProperty('onNappletBound');
  expect(api.auth.getUserPubkey()).toBeNull();
  expect(api.auth.getSigner()).toBeNull();
  expect(api.windowManager.createWindow()).toBeNull();
  expect(api.workerRelay.getWorkerRelay()).toBeNull();
  expect(api.relayPool.getRelayPool()).toBeNull();
  api.relayPool.trackSubscription();
  api.relayPool.openScopedRelay();
  expect(api.relayPool.selectRelayTier()).toEqual([]);
  expect(api.relayPool.publishToScopedRelay()).toBe(false);
  api.relayPool.closeScopedRelay();
  api.relayPool.untrackSubscription();
  api.relayConfig.addRelay();
  expect(api.relayConfig.getRelayConfig()).toEqual({ discovery: [], super: [], outbox: [] });
  expect(api.relayConfig.getNip66Suggestions()).toEqual([]);
  api.relayConfig.removeRelay();
  expect(await api.crypto.verifyEvent()).toBe(false);
  expect(await api.dm.sendDm()).toMatchObject({ success: false });
  api.hotkey.executeHotkeyFromForward();
  api.hotkeys.executeHotkeyFromForward();
  expect(api.config.getNappUpdateBehavior()).toBe('banner');
  const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  api.onNappletRevoked('detached');
  expect(warn).toHaveBeenCalledExactlyOnceWith('[wubl] device revoked', 'detached');
});

it('keeps only reviewed interaction grants when the runtime worker is blocked', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  createBridge.mockImplementationOnce(() => { throw Error('workers disabled'); });
  const host = makeHost({ runtimeWorker: true });
  expect(createBridge).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledOnce();
  expect(host.runtimePlacement).toBe('main');
  expect(await host.getRuntimeWorkerStats()).toBeNull();
  const reviewed = new FlowPeer({ reviewed: true });
  const handle = await reviewed.mountReady(host, { interactive: true });
  expect(handle.hash).toBe('b'.repeat(64));
  expect(handle.frame?.dataset.interactive).toBe('true');
  const restricted = await new FlowPeer().mountReady(host, { interactive: true, hash: handle.hash });
  expect(restricted.frame?.dataset.interactive).toBeUndefined();
  handle.close();
  expect(reviewed.dispose).toHaveBeenCalledOnce();
});

it('retains the main FLOW session when both runtime and independent workers are blocked', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  vi.stubGlobal('Worker', class { constructor() { throw Error('workers disabled'); } });
  createBridge.mockImplementationOnce((_adapter, options) => {
    options!.experimental!.runtimeWorker!.createWorker();
    throw Error('worker unexpectedly created');
  });
  const host = makeHost({ runtimeWorker: true, sinkWorker: true });
  expect(warn).toHaveBeenCalledTimes(2);
  expect(host.sinkWorkerFailures).toBe(0);
  const peer = new FlowPeer({ reviewed: true });
  const handle = await peer.mountReady(host);
  const { port1, port2 } = new MessageChannel();
  try { expect(() => host.attachMixer(port1)).toThrow('sink worker unavailable'); }
  finally { port1.close(); port2.close(); }
  const receive = vi.fn();
  handle.onMessage(receive);
  handle.send(render);
  await peer.expectWork(1);
  peer.reply(0);
  await until(() => expect(receive).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'block' })));
});

async function expectExpiry(host: DeviceHost, pending: Promise<unknown>, limit: number) {
  // Attach handlers to the assertion itself before advancing fake time.
  // An immediate wrong rejection must fail this test synchronously with its own cause.
  const advance = async () => {
    await vi.advanceTimersByTimeAsync(limit - 1);
    expect(host['pending'].size).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
  };
  await Promise.all([expect(pending).rejects.toThrow('Tone: device did not start'), advance()]);
  expect(host['routes'].size).toBe(0);
  expect(host['pending'].size).toBe(0);
  expect(vi.mocked(mountIframe).mock.calls[0]![0].signal?.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
}

const options = { title: 'Tone', protocol: 'flow', hash } as const;

it('expires a silent FLOW introduction at the requested deadline and releases its endpoint', async () => {
  vi.useFakeTimers();
  const host = makeHost(), peer = new FlowPeer({ silent: true });
  await expectExpiry(host, peer.mount(host, { timeoutMs: 10 }), 10);
  expect(peer.dispose).toHaveBeenCalledOnce();
  expect(host['local']['streams'].size).toBe(0);
});

it('bounds a projection that never supplies an endpoint even for a longer requested timeout', async () => {
  vi.useFakeTimers();
  const host = makeHost();
  vi.mocked(mountIframe).mockReturnValueOnce(new Promise<FrameBinding>(() => { /* stalled mount */ }));
  await expectExpiry(host, host.mount('osc', 'text', { ...options, timeoutMs: 12_000 }), 8000);
});

it('reclaims a binding that arrives after its registration deadline without opening its port', async () => {
  vi.useFakeTimers();
  const host = makeHost(), peer = new FlowPeer();
  let provide!: (binding: FrameBinding) => void;
  vi.mocked(mountIframe).mockReturnValueOnce(new Promise<FrameBinding>(resolve => { provide = resolve; }));
  await expectExpiry(host, host.mount('osc', 'text', { ...options, timeoutMs: 40 }), 40);
  provide(peer.iframe);
  await vi.advanceTimersByTimeAsync(0);
  expect(peer.dispose).toHaveBeenCalledOnce();
  expect(peer.messages).toEqual([]);
  expect(host['local']['streams'].size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it('clears registration before publishing any handle when the projection cannot be allocated', async () => {
  const host = makeHost();
  vi.mocked(mountIframe).mockRejectedValueOnce(Error('frame limit'));
  await expect(host.mount('osc', 'text', options)).rejects.toThrow('frame limit');
  expect(vi.mocked(mountIframe).mock.calls[0]![0].signal?.aborted).toBe(true);
  expect(host['routes'].size).toBe(0);
  expect(host['pending'].size).toBe(0);
  expect(host['local']['streams'].size).toBe(0);
});

it('buffers one introduction and private signals until the listener attaches, then drains once', async () => {
  const host = makeHost(), peer = new FlowPeer();
  const handle = await peer.mount(host);
  const state = { type: 'state', id: 'value', state: 0.25 };
  const wrong = new MessageChannel();
  const message = new MessageEvent('message', { data: state, ports: [wrong.port2] });
  try { window.dispatchEvent(message); }
  finally { wrong.port1.close(); wrong.port2.close(); }
  peer.signal(state);
  await until(() => expect(host['handles'].get(handle)?.buffer).toEqual([hello, state]));
  const first = vi.fn(), second = vi.fn();
  handle.onMessage(first);
  expect(first.mock.calls).toEqual([[hello], [state]]);
  handle.onMessage(second);
  await peer.configure(handle);
  await until(() => expect(second).toHaveBeenCalledExactlyOnceWith({ type: 'ready' }));
  expect(first).toHaveBeenCalledTimes(2);
  expect(fixture.attach).not.toHaveBeenCalled();
});

it.each(['before', 'during'])('drops buffered readiness when the configuration changes %s subscription', async when => {
  const host = makeHost(), peer = new FlowPeer();
  const handle = await peer.mount(host);
  const state = { type: 'state', id: 'value', state: 0.5 };
  peer.signal(state);
  await peer.configure(handle);
  await until(() => expect(host['handles'].get(handle)?.buffer).toEqual([hello, state, { type: 'ready' }]));
  if (when === 'before') handle.send(configure);
  const receive = vi.fn();
  handle.onMessage(value => {
    receive(value);
    if (when === 'during' && receive.mock.calls.length === 1) handle.send(configure);
  });
  expect(receive.mock.calls).toEqual([[hello], [state]]);
  expect(() => handle.send(render)).toThrow('not ready');
  await until(() => expect(peer.controls).toHaveLength(2));
  peer.signal({ type: 'ready' });
  await until(() => expect(receive.mock.calls).toEqual([[hello], [state], [{ type: 'ready' }]]));
  handle.send(render);
  await peer.expectWork(1);
});

it('stops draining the inbox to a listener that has been replaced', async () => {
  const host = makeHost(), peer = new FlowPeer();
  const handle = await peer.mount(host);
  const first = vi.fn(), next = vi.fn();
  const queued = { type: 'state', id: 'value', state: 0.25 };
  peer.signal(queued);
  await until(() => expect(host['handles'].get(handle)?.buffer).toEqual([hello, queued]));
  handle.onMessage(value => {
    first(value);
    handle.onMessage(next);
  });
  const fresh = { ...queued, state: 0.5 };
  peer.signal(fresh);
  await until(() => expect(next).toHaveBeenLastCalledWith(fresh));
  expect(first).toHaveBeenCalledExactlyOnceWith(hello);
});

it('keeps worker renders blocked when a ready notice lacks the active configuration', async () => {
  const host = current = start('combined');
  const peer = new FlowPeer({ reviewed: true });
  const handle = await peer.mount(host);
  const receive = vi.fn();
  handle.onMessage(receive);
  const channel = host['handles'].get(handle)!.channelId;
  const devices = fixture.attach.mock.calls[1]![2];
  const notice = { t: 'message', channel, payload: { type: 'ready' } };
  devices.postMessage(notice);
  devices.postMessage({ ...notice, configuration: 2 });
  const barrier = { type: 'state', id: 'value', state: 0.25 };
  peer.signal(barrier);
  await until(() => expect(receive.mock.calls).toEqual([[hello], [barrier]]));
  expect(() => handle.send(render)).toThrow('not ready');
  await peer.configure(handle);
  await until(() => expect(receive).toHaveBeenNthCalledWith(3, notice.payload));
  handle.send(render);
  await peer.expectWork(1);
});

it('reports a worker refusal without a reason and releases the pending registration', async () => {
  const host = current = start('combined');
  const peer = new FlowPeer({ reviewed: true, silent: true });
  const devices = fixture.attach.mock.calls[1]![2];
  const pending = peer.mount(host);
  const refuse = async () => {
    await until(() => expect(peer.messages).toHaveLength(1));
    const [windowId] = host['pending'].keys();
    devices.postMessage({ t: 'refused', windowId });
  };
  await Promise.all([expect(pending).rejects.toThrow('device flow unavailable'), refuse()]);
  expect(peer.dispose).toHaveBeenCalledOnce();
  expect(host['pending'].size).toBe(0);
  expect(host['routes'].size).toBe(0);
  const next = await new FlowPeer({ reviewed: true }).mountReady(host);
  expect(host['routes'].size).toBe(1);
  next.close();
});

it('clears a failed Open and its timer while earlier and later processors remain live', async () => {
  const host = makeHost();
  const first = await new FlowPeer().mountReady(host);
  vi.useFakeTimers();
  const broken = new FlowPeer();
  vi.spyOn(broken.pair.port1, 'postMessage').mockImplementationOnce(() => { throw Error('detached'); });
  await expect(broken.mount(host)).rejects.toThrow('port-error');
  expect(broken.dispose).toHaveBeenCalledOnce();
  expect(host['pending'].size).toBe(0);
  expect(host['routes'].size).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  const second = await new FlowPeer().mountReady(host);
  expect(host['routes'].size).toBe(2);
  first.close();
  second.close();
  expect(host['routes'].size).toBe(0);
});
