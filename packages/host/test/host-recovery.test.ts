import { fixture, frames, peers, createBridge } from './device-binding.ts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeviceHost, type DeviceHandle } from '../src/index.ts';
import { handleSinkMessage, SinkWorkerCore } from '../src/sink-worker-core.ts';
import type { HostWorkerMessage, WorkerHostMessage } from '../src/worker-protocol.ts';

// The chain processor is real. Only its clock, delivery and fault injection are controlled.
class LocalSink {
  onmessage?: (event: MessageEvent<WorkerHostMessage>) => void;
  onerror?: () => void;
  onmessageerror?: () => void;
  private core = new SinkWorkerCore(data => {
    const deliver = () => this.onmessage?.(new MessageEvent('message', { data }));
    if (data.t === 'pull') queueMicrotask(deliver);
    else deliver();
  });
  postMessage(message: HostWorkerMessage) { handleSinkMessage(this.core, message); }
  terminate() {
    this.core.closeLiveness();
    this.core.cancel();
  }
}

const ports: MessagePort[] = [];
const { remove, revoke, unobserve } = fixture;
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
  vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  vi.spyOn(console, 'error').mockImplementation(vi.fn());
});

afterEach(() => {
  activeHost?.['sinkMonitor'].stop();
  const worker = activeHost?.['worker'];
  if (worker instanceof LocalSink) worker.terminate();
  activeHost = undefined;
  for (const port of ports.splice(0)) port.close();
});

it('offers no signer, relays, network, or window privileges to a device', async () => {
  const host = new DeviceHost(document.createElement('main'));
  const api = host['adapter'];
  expect(createBridge).toHaveBeenCalledWith(api);
  expect(api.capabilities.resolveEnvironment()).toEqual({ domains: ['flow'], services: [] });
  expect(Object.keys(api.services)).toEqual(['flow']);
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

it('uses the main runtime and preserves a bundled interactive grant if the worker is blocked', async () => {
  createBridge.mockImplementationOnce(() => { throw new Error('workers disabled'); });
  const host = new DeviceHost(document.createElement('main'), { runtimeWorker:true });
  expect(createBridge).toHaveBeenCalledTimes(2);
  expect(host.runtimePlacement).toBe('main');
  expect(await host.getRuntimeWorkerStats()).toBeNull();
  const hash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  const handle = await host.mount('torus', '', { title:'torus', protocol:'napplet', interactive:true, hash, legacyInteractivePin:hash });
  expect(handle.hash).toBe(hash);
  expect(handle.frame?.dataset.interactive).toBe('true');
  expect(handle.frame?.allow).toBe('fullscreen *; accelerometer *; gyroscope *');
  handle.close();
  expect(unobserve).toHaveBeenCalledOnce();
});

it('retains the main sink when both runtime and independent workers are blocked', async () => {
  vi.stubGlobal('Worker', class { constructor() { throw Error('workers disabled'); } });
  createBridge.mockImplementationOnce((_adapter, options) => {
    options!.experimental!.runtimeWorker!.createWorker();
    throw new Error('worker unexpectedly created');
  });
  const host = new DeviceHost(document.createElement('main'), { runtimeWorker:true, sinkWorker:true });
  expect(console.warn).toHaveBeenCalledTimes(2);
  expect(host.sinkWorkerFailures).toBe(0);
  const handle = await mount(host);
  expect(() => host.attachMixer(new MessageChannel().port1)).toThrow('sink worker unavailable');
  handle.close();
});

it('expires a frame that never binds and ignores a late authentication after its deadline', async () => {
  vi.useFakeTimers();
  const host = new DeviceHost(document.createElement('main'));
  fixture.load.mockImplementationOnce(vi.fn());
  const pending = host.mount('osc', '', { title:'tone', timeoutMs:10, hash:'local' });
  const expired = expect(pending).rejects.toThrow('tone: device did not start');
  await vi.advanceTimersByTimeAsync(10);
  await expired;
  fixture.load.mock.calls[0]![0]();
  expect(host['routes'].size).toBe(0);
  expect(host['pending'].size).toBe(0);
  expect(remove).toHaveBeenCalledOnce();
  expect(unobserve).toHaveBeenCalledOnce();
  expect(revoke).toHaveBeenCalledWith('dev-osc-1');
  expect(vi.getTimerCount()).toBe(0);
});

it('fails a denied environment without attempting an open', async () => {
  const host = new DeviceHost(document.createElement('main'));
  const api = host['adapter'];
  vi.spyOn(api.capabilities, 'resolveEnvironment').mockReturnValue({ domains: [], services: [] });
  const open = vi.spyOn(api.services.flow, 'open');
  await expect(mount(host)).rejects.toThrow('not granted');
  expect(open).not.toHaveBeenCalled();
  expect(unobserve).toHaveBeenCalledOnce();
  expect(remove).toHaveBeenCalledOnce();
});

it('removes a frame when registration fails before observation', async () => {
  fixture.register.mockImplementationOnce(() => { throw Error('registration failed'); });
  const host = new DeviceHost(document.createElement('main'));
  await expect(mount(host)).rejects.toThrow('registration failed');
  expect(unobserve).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
});

it('buffers only active-flow signals before a listener is installed and drains them once', async () => {
  const { host } = startWorker();
  const handle = await mount(host), peer = peers[0]!;
  const hello = { type: 'hello', name: 'tone', transport: 'legacy' };
  peer.post({ type: 'flow.signal', flowId: 'other', payload: hello });
  peer.signal(hello);
  peer.signal('connected');
  await vi.waitFor(() => expect([...host['routes'].values()][0]?.buffer).toHaveLength(2));
  const first = vi.fn(), second = vi.fn();
  handle.onMessage(first);
  expect(first.mock.calls).toEqual([[hello], ['connected']]);
  handle.onMessage(second);
  peer.signal({ type: 'ready' });
  await vi.waitFor(() => expect(second).toHaveBeenCalledExactlyOnceWith({ type: 'ready' }));
  handle.close();
});

it('clears a failed offer and its timer while earlier and later processors remain live', async () => {
  vi.useFakeTimers();
  const host = new DeviceHost(document.createElement('main'));
  const first = await mount(host);
  vi.spyOn(host['local'].service, 'open').mockImplementationOnce(() => { throw Error('detached'); });
  await expect(mount(host)).rejects.toThrow('detached');
  expect(host['pending'].size).toBe(0);
  expect(host['routes'].size).toBe(1);
  const second = await mount(host);
  expect(host['routes'].size).toBe(2);
  first.close();
  second.close();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['accepted', 'rejected'])('discards a late replacement after disposal when the offer is %s', async outcome => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const { starting, restored, closed } = observe(handle);
  const flow = host['local'].service, open = flow.open.bind(flow);
  vi.spyOn(flow, 'open').mockImplementationOnce((...args) => {
    const next = outcome === 'accepted' ? open(...args) : null;
    handle.close();
    return next;
  });
  worker.onerror!();
  expect(starting).toHaveBeenCalledWith('sink worker failed', []);
  expect(restored).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
  expect(unobserve).toHaveBeenCalledOnce();
  expect(host['routes'].size).toBe(0);
});

it('does not send during replacement and closes exactly once after a missed recovery deadline', async () => {
  vi.useFakeTimers();
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const { starting, restored, closed } = observe(handle);
  vi.spyOn(host['local'], 'reopen').mockImplementationOnce(vi.fn());
  worker.onmessageerror!();
  expect(starting).toHaveBeenCalledWith('sink worker message could not be decoded', []);
  expect(() => handle.send('note')).toThrow('reconnecting');
  await vi.advanceTimersByTimeAsync(2000);
  handle.close();
  expect(restored).not.toHaveBeenCalled();
  expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker recovery timed out');
  expect(unobserve).toHaveBeenCalledOnce();
});

it.each(['revoked', undefined])('reports a failed replacement offer exactly once (%s)', async error => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const { restored, closed } = observe(handle);
  vi.spyOn(host['local'].service, 'open').mockImplementationOnce(() => {
    if (error) throw Error(error);
    return null;
  });
  worker.onerror!();
  expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker recovery failed: ' + (error ?? 'device flow unavailable'));
  expect(host['routes'].size).toBe(0);
  expect(restored).not.toHaveBeenCalled();
  handle.close();
  expect(unobserve).toHaveBeenCalledOnce();
});

it.each([Error('session lost'), 'session lost'])('will not offer another flow after failed retirement (%s)', async failure => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const { restored, closed } = observe(handle);
  const next = vi.spyOn(host['local'].service, 'open');
  vi.spyOn(host['local'], 'reopen').mockImplementationOnce(() => { throw failure; });
  worker.onerror!();
  expect(closed).toHaveBeenCalledExactlyOnceWith('sink worker recovery failed: session lost');
  expect(restored).not.toHaveBeenCalled();
  expect(next).not.toHaveBeenCalled();
});

it('isolates throwing lifecycle callbacks while restoring the other route in place', async () => {
  const { host, worker } = startWorker();
  const broken = await mount(host);
  const survivor = await mount(host);
  const ambiguous = await mount(host);
  const first = observe(broken);
  const second = observe(survivor);
  const duplicate = observe(ambiguous);
  const problem = Error('handler failed');
  const fail = () => { throw problem; };
  first.starting.mockImplementation(fail);
  first.closed.mockImplementation(fail);
  second.restored.mockImplementation(fail);
  for (const t0 of [1024, 512]) survivor.send({ type:'render', t0, frames:2 });
  for (const t0 of [1024, 512, 512]) ambiguous.send({ type:'render', t0, frames:2 });
  expect(() => survivor.send({ type:'render', t0:'03', frames:2 })).toThrow(/invalid render/);
  worker.onerror!();
  await vi.waitFor(() => expect(second.restored).toHaveBeenCalledOnce());
  expect(first.restored).not.toHaveBeenCalled();
  expect(first.closed).toHaveBeenCalledOnce();
  expect(second.starting).toHaveBeenCalledWith('sink worker failed', [512,1024]);
  expect(second.closed).not.toHaveBeenCalled();
  expect(duplicate.starting).toHaveBeenCalledWith('sink worker failed', [512,1024]);
  expect(duplicate.closed).toHaveBeenCalledOnce();
  expect(duplicate.restored).not.toHaveBeenCalled();
  expect(console.error).toHaveBeenCalledTimes(3);
  survivor.send({ type:'note' });
  await vi.waitFor(() => expect(peers[1]!.messages).toContainEqual({
    type: 'flow.signal', flowId: peers[1]!.flowId, payload: { type:'note' },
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
  expect(() => handle.send({ type:'render', t0:512, frames:2 })).toThrow('conflicts');
  const pcm = Float32Array.of(0, 0.25, 1, -1);
  const peer = peers[0]!;
  await vi.waitFor(() => expect(peer.pulls).toHaveLength(1));
  peer.reply(peer.pulls[0]!, pcm);
  await vi.waitFor(() => expect(result).toHaveBeenCalledExactlyOnceWith({ t:'blk', token:2, track:0, t0:512, data:pcm }));
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms:[null] });
  handle.close();
});

it('rejects all open requests on a decode error and processes subsequent worker failures only once', async () => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const closed = vi.fn();
  handle.onClosed(closed);
  const failure = 'sink worker message could not be decoded';
  fixture.load.mockImplementationOnce(() => { worker.onmessageerror!(); worker.onerror!(); });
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
  expect(fixture.load).toHaveBeenCalledOnce();
});

it('clears only that channel’s normal renders on close and permits chains after a matching reply', async () => {
  const { host } = startWorker();
  const first = await mount(host), second = await mount(host);
  const block = { track:0, t0:512, frames:2, bpm:120, playing:true, direct:false };
  const send = () => host.sendChain([{ handle:second, events:[] }], block, vi.fn());
  for (const handle of [first, second]) handle.send({ type:'render', ...block });
  second.send({ type:'render', ...block });
  first.close();
  expect(send()).toBe(false);
  const reply = vi.fn();
  second.onMessage(reply);
  const pcm = Float32Array.of(0, -0.5, 0.5, 0);
  const peer = peers[1]!;
  await vi.waitFor(() => expect(peer.pulls).toHaveLength(2));
  peer.reply(peer.pulls[0]!, pcm);
  await vi.waitFor(() => expect(reply).toHaveBeenCalledWith({ type:'block', t0:512, frames:2, pcm }));
  expect(send()).toBe(false);
  peer.reply(peer.pulls[1]!, pcm);
  await vi.waitFor(() => expect(reply).toHaveBeenCalledTimes(2));
  expect(send()).toBe(true);
  host.cancelChains(0);
  second.close();
});

it('reserves one shared credit pool for queued worker pulls and ordinary renders before moving input', async () => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const stage = [{ handle, events: [] }];
  const chain = (t0: number) => host.sendChain(stage, { track:0, t0, frames:1, bpm:120, playing:true, direct:false }, vi.fn());
  const ordinary = { type: 'render', t0: 0, frames: 1 };
  for (let i = 0; i < 255; i++) handle.send(ordinary);
  expect(chain(512)).toBe(true);
  const post = vi.spyOn(worker, 'postMessage');
  const input = Float32Array.of(0.5, 0.25);
  expect(() => handle.send({ ...ordinary, input }, true)).toThrow('pull refused');
  expect(input.byteLength).toBe(8);
  expect(chain(1024)).toBe(false);
  expect(post).not.toHaveBeenCalled();
  host.cancelChains();
  handle.send({ ...ordinary, input }, true);
  expect(input.byteLength).toBe(0);
  expect(chain(1536)).toBe(false);
  handle.close();
});

it('settles the affected job and revokes its frame even if worker retirement and observation cleanup fail', async () => {
  const { host, worker } = startWorker();
  const handle = await mount(host);
  const survivor = await mount(host), other = vi.fn();
  const done = vi.fn();
  const block = { track:0, t0:512, frames:2, bpm:120, playing:true, direct:false };
  expect(host.sendChain([{ handle, events:[] }], block, done)).toBe(true);
  expect(host.sendChain([{ handle:survivor, events:[] }], block, other)).toBe(true);
  vi.spyOn(worker, 'postMessage').mockImplementationOnce(() => { throw Error('control refused'); });
  vi.spyOn(host['local'], 'close').mockImplementationOnce(() => { throw Error('already revoked'); });
  unobserve.mockImplementationOnce(() => { throw Error('observer gone'); });
  handle.close();
  expect(done).toHaveBeenCalledExactlyOnceWith({ ms: [], error: 'channel closed' });
  expect(revoke).toHaveBeenCalledOnce();
  expect(other).not.toHaveBeenCalled();
  survivor.close();
  expect(frames.size).toBe(0);
  expect(console.warn).toHaveBeenCalledTimes(3);
  expect(host.sinkWorkerFailures).toBe(0);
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
  expect(() => handle.send({ type:'render', t0:0, frames:2 })).toThrow('conflicts');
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
  handle.send({ type:'render', t0:1024, frames:2 });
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

it('ignores malformed and stale worker notices and closes a route only once', async () => {
  const { host, worker } = startWorker();
  const handle = await mount(host), peer = peers[0]!;
  const closed = vi.fn();
  handle.onClosed(closed);
  worker.onmessage?.(new MessageEvent('message'));
  worker.onmessage?.(new MessageEvent('message', { data: { t: 'device', channel: 'gone', payload: 'stale' } }));
  expect(closed).not.toHaveBeenCalled();
  peer.post({ type: 'flow.close', flowId: peer.flowId });
  peer.post({ type: 'flow.close', flowId: peer.flowId });
  await vi.waitFor(() => expect(closed).toHaveBeenCalledExactlyOnceWith('closed'));
  expect(host['routes'].size).toBe(0);
  handle.close();
  expect(remove).toHaveBeenCalledOnce();
});

it('ignores a final signal during recovery when another callback disposes the next route', async () => {
  const { host, worker } = startWorker();
  const first = await mount(host), next = await mount(host);
  const a = observe(first), b = observe(next);
  const delivered = vi.fn(), peer = peers[0]!;
  first.onMessage(delivered);
  a.starting.mockImplementation(() => {
    const late = { type: 'flow.signal', flowId: peer.flowId, payload: 'late' };
    peer.service.handleMessage(peer.windowId, late, vi.fn());
    next.close();
  });
  worker.onerror!();
  expect(delivered).not.toHaveBeenCalled();
  expect(a.restored).toHaveBeenCalledOnce();
  expect(b.starting).not.toHaveBeenCalled();
  expect(b.restored).not.toHaveBeenCalled();
  first.close();
});
