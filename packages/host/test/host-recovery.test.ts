import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeviceHost, type DeviceHandle } from '../src/index.ts';
import { handleSinkMessage, SinkWorkerCore } from '../src/sink-worker-core.ts';
import type { HostWorkerMessage, WorkerHostMessage } from '../src/worker-protocol.ts';

const createBridge = vi.hoisted(() => vi.fn());
vi.mock('@kehto/shell', () => ({
  createShellBridge: createBridge,
  originRegistry: { register: vi.fn(), setEnvironment: vi.fn() },
  prepareNappletSrcdoc: (html: string) => html,
  resolveShellEnvironment: () => ({ capabilities: { domains: [] } }),
}));

// Use real INC ports and the production sink core. Control delivery is local so
// a rejected transfer or late open acknowledgement can be injected precisely.
class LocalSink {
  onmessage?: (event: MessageEvent<WorkerHostMessage>) => void;
  onerror?: () => void;
  onmessageerror?: () => void;
  private core = new SinkWorkerCore(data => this.onmessage?.(new MessageEvent('message', { data })));
  postMessage(message: HostWorkerMessage) { handleSinkMessage(this.core, message); }
  terminate() {
    this.core.closeLiveness();
    this.core.cancel();
  }
}

const ports: MessagePort[] = [];
const traffic = vi.fn();
const accept = (port: MessagePort, id: string) => port.postMessage({ type:'inc.channel.open.result', id, channelId:id });
const open = vi.fn(accept);
const revoke = vi.fn(), unobserve = vi.fn(), remove = vi.fn();
const lookup = vi.fn<(id: string) => Promise<string | null>>(async id => id);

function handleMessage(event: MessageEvent) {
  const port = event.ports[0]!;
  ports.push(port);
  port.onmessage = ({ data }) => {
    traffic(data);
    if (data.type === 'inc.channel.open') open(port, data.id);
  };
}

function frame() {
  return { contentWindow:null, style:{}, sandbox:{}, dataset:{}, setAttribute:vi.fn(), append:vi.fn(), remove };
}

const main = { handleMessage, observeFrame: () => unobserve, revokeNapplet:revoke, runtime:{ getIncEndpointId:lookup } };
const mount = (host: DeviceHost) => host.mount('osc', '', { title:'tone', hash:'a'.repeat(64) });

let activeHost: DeviceHost | undefined;
function startWorker() {
  const host = new DeviceHost(document.createElement('main'), { sinkWorker:true });
  activeHost = host;
  const worker = host['worker'];
  if (!(worker instanceof LocalSink)) throw Error('sink not connected');
  return { host, worker };
}

function observe(handle: DeviceHandle) {
  const starting = vi.fn(), restored = vi.fn(), closed = vi.fn();
  handle.onReconnecting!(starting);
  handle.onReconnected!(restored);
  handle.onClosed(closed);
  return { starting, restored, closed };
}

beforeEach(() => {
  vi.stubGlobal('Worker', LocalSink);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', { createElement:frame, body:{ append:vi.fn() } });
  createBridge.mockReturnValue(main);
  vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  vi.spyOn(console, 'error').mockImplementation(vi.fn());
});

afterEach(() => {
  // Stop the close listener synchronously so it cannot fire in the next test.
  activeHost?.['sinkMonitor'].stop();
  const worker = activeHost?.['worker'];
  if (worker instanceof LocalSink) worker.terminate();
  activeHost = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  for (const port of ports.splice(0)) port.close();
});

it('offers no signer, relays, network, or window privileges to a device', async () => {
  const host = new DeviceHost(document.createElement('main'));
  const api = host['adapter'];
  expect(createBridge).toHaveBeenCalledWith(api);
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
  expect(api.relayConfig.getRelayConfig()).toEqual({ discovery:[], super:[], outbox:[] });
  expect(api.relayConfig.getNip66Suggestions()).toEqual([]);
  api.relayConfig.removeRelay();
  expect(await api.crypto.verifyEvent()).toBe(false);
  expect(await api.dm.sendDm()).toMatchObject({ success:false });
  api.hotkey.executeHotkeyFromForward();
  api.hotkeys.executeHotkeyFromForward();
  expect(api.config.getNappUpdateBehavior()).toBe('banner');
  expect(api.filterNappletMessage()).toBe('dispatch');
  api.onNappletRevoked('detached');
  expect(console.warn).toHaveBeenCalledExactlyOnceWith('[wubl] device revoked', 'detached');
});

it('destroys a worker bridge missing endpoint lookup before mounting on the main runtime', async () => {
  const destroy = vi.fn();
  createBridge.mockReturnValueOnce({ destroy });
  const host = new DeviceHost(document.createElement('main'), { runtimeWorker:true });
  expect(destroy).toHaveBeenCalledOnce();
  expect(createBridge).toHaveBeenCalledTimes(2);
  expect(host.runtimePlacement).toBe('main');
  expect(await host.getRuntimeWorkerStats()).toBeNull();
  const handle = await host.mount('keys', '', { title:'keys', interactive:true });
  expect(handle.hash).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  expect(handle.frame.dataset.interactive).toBe('true');
  expect(handle.frame.allow).toContain('fullscreen');
  handle.close();
  expect(unobserve).toHaveBeenCalledOnce();
});

it('retains the main sink when both runtime and independent workers are blocked', async () => {
  vi.stubGlobal('Worker', class { constructor() { throw Error('workers disabled'); } });
  createBridge.mockImplementationOnce((_adapter, options) => options.experimental.runtimeWorker.createWorker());
  const host = new DeviceHost(document.createElement('main'), { runtimeWorker:true, sinkWorker:true });
  expect(console.warn).toHaveBeenCalledTimes(2);
  expect(host.sinkWorkerFailures).toBe(0);
  const handle = await mount(host);
  expect(() => host.attachMixer(ports[0]!)).toThrow('sink worker unavailable');
  handle.close();
});

it('removes an unresponsive frame after the endpoint registration deadline', async () => {
  vi.useFakeTimers();
  const host = new DeviceHost(document.createElement('main'));
  lookup.mockResolvedValue(null);
  const pending = host.mount('osc', '', { title:'tone', timeoutMs:10, hash:'local' });
  const expired = expect(pending).rejects.toThrow('tone: device did not start');
  await vi.advanceTimersByTimeAsync(15);
  await expired;
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledOnce();
  expect(unobserve).toHaveBeenCalledOnce();
  expect(revoke).toHaveBeenCalledWith('dev-osc-1');
  expect(vi.getTimerCount()).toBe(0);
});

it('bounds a stuck asynchronous lookup even when it never settles', async () => {
  vi.useFakeTimers();
  lookup.mockImplementationOnce(() => new Promise(() => {}));
  const pending = mount(new DeviceHost(document.createElement('main')));
  const expired = expect(pending).rejects.toThrow('tone: endpoint lookup timed out');
  await vi.advanceTimersByTimeAsync(8000);
  await expired;
  expect(remove).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('cleans up the observed frame when the hidden sink cannot be allocated', async () => {
  vi.mocked(document.body.append).mockImplementationOnce(() => { throw Error('frame limit'); });
  const host = new DeviceHost(document.createElement('main'));
  await expect(mount(host)).rejects.toThrow('frame limit');
  expect(unobserve).toHaveBeenCalledOnce();
  expect(remove).toHaveBeenCalledOnce();
  expect(revoke).toHaveBeenCalledWith('dev-osc-1');
  expect(ports).toHaveLength(0);
});

it('takes over the sink locally if the worker cannot accept its port and buffers the first hello once', async () => {
  const { host, worker } = startWorker();
  vi.spyOn(worker, 'postMessage').mockImplementationOnce(() => { throw Error('transfer denied'); });
  const handle = await mount(host);
  expect(host.sinkWorkerFailures).toBe(1);
  const peer = ports[0]!;
  const channelId = open.mock.calls[0]![1];
  const hello = { type:'hello', name:'tone' };
  const emit = (payload: unknown) => peer.postMessage({ type:'inc.channel.event', channelId, payload });
  peer.postMessage(null);
  peer.postMessage({ type:'inc.channel.event', channelId:'unknown', payload:hello });
  emit(hello);
  emit('connected');
  peer.postMessage({ type:'inc.channel.open.result', id:'missing' });
  // A subsequent out-of-band open result acts as an ordering fence on the same port.
  peer.postMessage({ type:'inc.channel.open.result', id:'expired', channelId:'expired' });
  await vi.waitFor(() => expect(traffic).toHaveBeenCalledWith({type:'inc.channel.close', channelId:'expired'}));
  const first = vi.fn(), second = vi.fn();
  handle.onMessage(first);
  expect(first.mock.calls).toEqual([[hello], ['connected']]);
  handle.onMessage(second);
  emit({ type:'ready' });
  await vi.waitFor(() => expect(second).toHaveBeenCalledExactlyOnceWith({ type:'ready' }));
  handle.close();
});

it('clears a failed open and its timer so another mount can immediately reuse that sink', async () => {
  const { host, worker } = startWorker();
  const first = await mount(host);
  vi.spyOn(worker, 'postMessage').mockImplementationOnce(() => { throw Error('detached'); });
  await expect(mount(host)).rejects.toThrow('detached');
  expect(host['pending'].size).toBe(0);
  expect(host['sinks'][0]?.channels).toBe(1);
  const second = await mount(host);
  expect(ports).toHaveLength(1);
  first.close();
  second.close();
});

it('reclaims a pending reservation and closes a late channel after an open timeout', async () => {
  vi.useFakeTimers();
  const host = new DeviceHost(document.createElement('main'));
  open.mockImplementationOnce(vi.fn());
  const pending = host.mount('osc', '', { title:'tone', timeoutMs:40, hash:'local' });
  const expired = expect(pending).rejects.toThrow('tone: channel open timed out');
  await vi.advanceTimersByTimeAsync(40);
  await expired;
  vi.useRealTimers();
  await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
  const [port, id] = open.mock.calls[0]!;
  accept(port, id);
  await vi.waitFor(() => expect(traffic).toHaveBeenCalledWith({ type:'inc.channel.close', channelId:id }));
  expect(host['sinks'][0]?.channels).toBe(0);
  expect(remove).toHaveBeenCalledOnce();
});

it.each(['accepted', 'rejected'])('releases a recovery reservation after disposal when the late open is %s', async result => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const { starting, restored, closed } = observe(handle);
  open.mockImplementationOnce((port, id) => {
    handle.close();
    if (result === 'accepted') accept(port, id);
    else port.postMessage({ type:'inc.channel.open.result', id, error:'late rejection' });
  });
  worker.onerror!();
  expect(starting).toHaveBeenCalledWith('sink worker failed', []);
  await vi.waitFor(() => {
    expect(open).toHaveBeenCalledTimes(2);
    expect(host['sinks'][0]?.channels).toBe(0);
    if (result === 'accepted') expect(traffic).toHaveBeenLastCalledWith({
      type:'inc.channel.close', channelId:open.mock.calls[1]![1],
    });
  });
  expect(restored).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
  expect(unobserve).toHaveBeenCalledOnce();
});

it('ignores a lookup that finishes after the device closed during reconnect', async () => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const { starting, restored, closed } = observe(handle);
  worker.onmessageerror!();
  expect(starting).toHaveBeenCalledWith('sink worker message could not be decoded', []);
  expect(() => handle.send('note')).toThrow('reconnecting');
  handle.close();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(open).toHaveBeenCalledOnce();
  expect(restored).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
});

it.each(['revoked', undefined])('reports a failed replacement open exactly once (%s)', async error => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const { restored, closed } = observe(handle);
  open.mockImplementationOnce((port, id) => port.postMessage({ type:'inc.channel.open.result', id, error }));
  worker.onerror!();
  await vi.waitFor(() => expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker recovery failed: ' + (error ?? 'channel open failed')));
  expect(host['sinks'][0]?.channels).toBe(0);
  expect(restored).not.toHaveBeenCalled();
  handle.close();
  expect(unobserve).toHaveBeenCalledOnce();
});

it('normalizes a non-Error rejection from the replacement endpoint lookup', async () => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const { restored, closed } = observe(handle);
  lookup.mockRejectedValueOnce('endpoint lost');
  worker.onerror!();
  await vi.waitFor(() => expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker recovery failed: endpoint lost'));
  expect(restored).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledOnce();
});

it('avoids creating a second endpoint after failed sink revocation', async () => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const { starting, restored, closed } = observe(handle);
  const failure = Error('cannot revoke');
  revoke.mockImplementationOnce(() => { throw failure; });
  worker.onerror!();
  expect(starting).toHaveBeenCalledOnce();
  expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker failed');
  expect(restored).not.toHaveBeenCalled();
  expect(console.warn).toHaveBeenCalledWith('[wubl] could not close a failed sink endpoint', failure);
  expect(remove).toHaveBeenCalledTimes(2);
  expect(lookup).toHaveBeenCalledOnce();
});

it('isolates throwing lifecycle callbacks while restoring the other route in place', async () => {
  const { host, worker } = startWorker();
  const broken = await mount(host);
  const survivor = await mount(host);
  const first = observe(broken);
  const second = observe(survivor);
  const problem = Error('handler failed');
  const fail = () => { throw problem; };
  first.starting.mockImplementation(fail);
  first.closed.mockImplementation(fail);
  second.restored.mockImplementation(fail);
  for (const t0 of [1024, 512, '03', 512]) survivor.send({ type:'render', t0 });
  worker.onerror!();
  await vi.waitFor(() => expect(second.restored).toHaveBeenCalledOnce());
  expect(first.restored).not.toHaveBeenCalled();
  expect(first.closed).toHaveBeenCalledOnce();
  expect(second.starting).toHaveBeenCalledWith('sink worker failed', [512,1024]);
  expect(second.closed).not.toHaveBeenCalled();
  expect(console.error).toHaveBeenCalledTimes(3);
  survivor.send({ type:'note' });
  await vi.waitFor(() => expect(traffic).toHaveBeenCalledWith({
    type:'inc.channel.emit', channelId:open.mock.calls.at(-1)![1], payload:{ type:'note' },
  }));
  survivor.close();
});

it('keeps a failed worker post retryable and routes the next successful job to the attached mixer', async () => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  host.attachMixer(port1, false);
  const result = vi.fn();
  port2.onmessage = event => result(event.data);
  const block = { track:0, t0:512, frames:2, bpm:120, playing:true, direct:true };
  const stages = [{ handle, events:[] }];
  const done = vi.fn();
  vi.spyOn(worker, 'postMessage').mockImplementationOnce(() => { throw Error('clone refused'); });
  expect(host.sendChain(stages, { ...block, token:0 }, done)).toBe(false);
  expect(host.sendChain(stages, { ...block, token:1 }, done)).toBe(false);
  expect(host.sendChain(stages, block, done, () => 0)).toBe(false);
  expect(host.sendChain(stages, block, done, () => 2)).toBe(true);
  expect(host.sendChain(stages, block, done)).toBe(false);
  expect(() => handle.send({ type:'render', t0:512 })).toThrow('conflicts');
  const pcm = Float32Array.of(0, 0.25, 1, -1);
  ports[0]!.postMessage({ type:'inc.channel.event', channelId:open.mock.calls[0]![1],
    payload:{ type:'block', t0:512, frames:2, pcm } });
  await vi.waitFor(() => expect(result).toHaveBeenCalledExactlyOnceWith({ t:'blk', token:2, track:0, t0:512, data:pcm }));
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms:[null] });
  handle.close();
});

it('rejects all open requests on a decode error and processes subsequent worker failures only once', async () => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const closed = vi.fn();
  handle.onClosed(closed);
  const failure = 'worker decode failed';
  open.mockImplementationOnce(() => {
    worker.onmessage?.(new MessageEvent('message', { data:{ t:'sinkError', sink:0, reason:failure } }));
    worker.onmessageerror!();
  });
  await expect(mount(host)).rejects.toThrow(failure);
  expect(closed).toHaveBeenCalledExactlyOnceWith(failure);
  expect(host.sinkWorkerFailures).toBe(1);
  expect(host['pending'].size).toBe(0);
});

it('does not dispose a handle twice when recovery itself closes the device', async () => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const { starting, restored, closed } = observe(handle);
  starting.mockImplementation(() => handle.close());
  worker.onerror!();
  expect(unobserve).toHaveBeenCalledOnce();
  expect(restored).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
  expect(lookup).toHaveBeenCalledOnce();
});

it('clears only that channel’s normal renders on close and permits chains after a matching reply', async () => {
  const { host } = startWorker();
  const first = await mount(host), second = await mount(host);
  const block = { track:0, t0:512, frames:2, bpm:120, playing:true, direct:false };
  const send = () => host.sendChain([{ handle:second, events:[] }], block, vi.fn());
  for (const handle of [first, second]) handle.send({ type:'render', ...block });
  first.close();
  expect(send()).toBe(false);
  const reply = vi.fn();
  second.onMessage(reply);
  const pcm = Float32Array.of(0, -0.5, 0.5, 0);
  ports[0]!.postMessage({ type:'inc.channel.event', channelId:open.mock.calls[1]![1],
    payload:{ type:'block', t0:512, frames:2, pcm } });
  await vi.waitFor(() => expect(reply).toHaveBeenCalledWith({ type:'block', t0:512, frames:2, pcm }));
  expect(send()).toBe(true);
  host.cancelChains(0);
  second.close();
});

it('rejects the 33rd in-flight block and releases the correct slot after one track is cancelled', async () => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const done = vi.fn(), slow = vi.fn();
  const stages = [{ handle, events:[] }];
  const send = (i: number) => host.sendChain(stages,
    { track:i, t0:512 * i, frames:2, bpm:120, playing:true, direct:false }, done, undefined, slow);
  for (let i = 0; i < 32; i++) expect(send(i)).toBe(true);
  expect(send(32)).toBe(false);
  const problem = Error('handler failure');
  const fail = () => { throw problem; };
  slow.mockImplementationOnce(fail);
  done.mockImplementationOnce(fail);
  const notice = new MessageEvent<WorkerHostMessage>('message', { data:{ t:'stalled', id:1, stage:0, at:Date.now() } });
  worker.onmessage?.(notice);
  host.cancelChains(0);
  worker.onmessage?.(notice);
  expect(slow).toHaveBeenCalledExactlyOnceWith(0);
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms:[], error:'cancelled' });
  expect(console.error).toHaveBeenCalledTimes(2);
  expect(() => handle.send({ type:'render', t0:0 })).toThrow('conflicts');
  expect(send(32)).toBe(true);
  host.cancelChains();
  expect(done).toHaveBeenCalledTimes(33);
  handle.close();
});

it.each([[500, 4000], [3000, 5000]])('expires a lost chain with a %i ms stage limit while pongs continue', async (slowAfterMs, limit) => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  vi.useFakeTimers();
  const done = vi.fn();
  // Only the chain command was dropped. Liveness probes still pass through.
  vi.spyOn(worker, 'postMessage').mockImplementationOnce(vi.fn());
  const block = { track:0, t0:512, frames:2, bpm:120, playing:true, direct:false, slowAfterMs };
  expect(host.sendChain([{ handle, events:[] }], block, done)).toBe(true);
  vi.advanceTimersByTime(limit - 1);
  expect(done).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms:[], error:'sink worker unresponsive' });
  expect(host.sinkWorkerFailures).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('reclaims both normal and cancelled frame keys at their independent deadlines', async () => {
  const { host } = startWorker();
  const handle = await mount(host);
  vi.useFakeTimers();
  const stages = [{ handle, events:[] }];
  const send = (t0: number) => host.sendChain(stages, { track:0, t0, frames:2, bpm:120, playing:true, direct:false }, vi.fn());
  expect(send(512)).toBe(true);
  host.cancelChains();
  handle.send({ type:'render', t0:1024 });
  vi.advanceTimersByTime(2999);
  expect(send(512)).toBe(false);
  vi.advanceTimersByTime(1);
  expect(send(512)).toBe(true);
  host.cancelChains();
  vi.advanceTimersByTime(1999);
  expect(send(1024)).toBe(false);
  vi.advanceTimersByTime(1);
  expect(send(1024)).toBe(true);
  host.cancelChains();
  handle.close();
});

it('ignores malformed and stale sink notices and closes a route only once without a reason', async () => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const closed = vi.fn();
  handle.onClosed(closed);
  const message = { type:'inc.channel.closed', channelId:open.mock.calls[0]![1] };
  const emit = (sink: number) => worker.onmessage?.(new MessageEvent('message', { data:{ t:'sink', sink, message } }));
  worker.onmessage?.(new MessageEvent('message'));
  emit(99);
  expect(closed).not.toHaveBeenCalled();
  emit(0);
  emit(0);
  expect(closed).toHaveBeenCalledExactlyOnceWith('closed');
  expect(host['sinks'][0]?.channels).toBe(0);
  handle.close();
});
