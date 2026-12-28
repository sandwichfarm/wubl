import { afterEach, expect, it, vi } from 'vitest';
import type { RuntimeWorkerSetupContext } from '@kehto/shell';
import { Op } from '@sandwichfarm/flow/types';
import { configure, FlowPeer, hello, until } from './flow-peer.ts';
import type { FlowBinding } from '../src/flow-processor.ts';
import type { DeviceNotice } from '../src/device-flow.ts';
import type { HostWorkerMessage, WorkerHostMessage } from '../src/worker-protocol.ts';

const ports: MessagePort[] = [];
function channel<T>() {
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  const seen: T[] = [];
  port1.onmessage = ({ data }) => seen.push(data);
  return { host: port1, worker: port2, seen };
}

afterEach(() => {
  for (const port of ports.splice(0)) port.close();
  vi.unstubAllGlobals();
  vi.doUnmock('@kehto/shell');
  vi.doUnmock('../src/sink-worker-core.ts');
  vi.resetModules();
});

// Dispatch while the real sink implementation, including its Wasm dependencies,
// is still loading. This also fails if a static import delays registration.
function duringLoad(dispatch: () => void) {
  vi.doMock('../src/sink-worker-core.ts', async load => {
    dispatch();
    return load<typeof import('../src/sink-worker-core.ts')>();
  });
}

it('queues the first controls and PCM in order, then switches to direct dispatch', async () => {
  const seen: WorkerHostMessage[] = [];
  const scope = {
    onmessage: null as null | ((event: MessageEvent<HostWorkerMessage>) => void),
    postMessage: (message: WorkerHostMessage, options: StructuredSerializeOptions) =>
      seen.push(structuredClone(message, options)),
  };
  vi.stubGlobal('self', scope);
  const send = (data: HostWorkerMessage) => scope.onmessage!(new MessageEvent('message', { data }));
  const input = Float32Array.of(0.5, -0.75, 0, 1);
  const render = { type:'render', t0:0, frames:2, input };
  const configure = { t:'device', channel:'one', payload:{type:'configure'} } as const;
  duringLoad(() => {
    send(configure);
    send({ t:'device', channel:'one', payload:render });
    send({ t:'ping', id:2 });
    expect(seen).toEqual([]);
    expect(input.byteLength).toBe(16);
  });
  await import('../src/sink-worker.ts');
  expect(input.byteLength).toBe(0);
  send({ t:'ping', id:3 });
  expect(seen).toEqual([configure,
    { t:'device', channel:'one', payload:{...render,input:Float32Array.of(0.5, -0.75, 0, 1)} },
    { t:'pong', id:2 }, { t:'pong', id:3 },
  ]);
});

type Setup = (context: Pick<RuntimeWorkerSetupContext, 'onMediaPort'>) => Promise<object>;

// Preserve early private posts while the worker is still loading its Wasm implementation.
async function combined() {
  const scope = new EventTarget();
  vi.stubGlobal('self', scope);
  vi.stubGlobal('document', { createElement: () => ({ dataset: {} }) });
  const startRuntimeWorker = vi.fn<(_scope: EventTarget, setup: Setup) => void>();
  vi.doMock('@kehto/shell', () => ({ startRuntimeWorker, dedicatedWorkerScope: () => scope }));
  const chain = channel<WorkerHostMessage>(), devices = channel<DeviceNotice>(), ignored = channel<unknown>();
  const peer = new FlowPeer({ reviewed: true });
  const route = 'flow-1';
  const binding: FlowBinding = {
    channel: route, windowId: 'instrument', generation: 1, rate: 48000, native: true, port: peer.pair.port1,
  };
  duringLoad(() => {
    expect(startRuntimeWorker.mock.calls[0]?.[0]).toBe(scope);
    chain.host.postMessage({ t: 'ping', id: 7 });
    devices.host.postMessage({ t: 'bindFlow', binding }, [binding.port]);
  });
  await import('../src/runtime-sink-worker.ts');
  const setup = startRuntimeWorker.mock.calls[0]![1];
  const onMediaPort = vi.fn<RuntimeWorkerSetupContext['onMediaPort']>(register => {
    register('unrelated', ignored.worker);
    register('wubl-sink-control', chain.worker);
    return () => {};
  });
  const result = await setup({ onMediaPort });
  expect(result).not.toHaveProperty('services.flow');
  expect(result).not.toHaveProperty('onNappletBound');
  expect(ignored.worker.onmessage).toBeNull();
  const attach = onMediaPort.mock.calls[0]![0];
  attach('wubl-device-control', devices.worker);
  await until(() => {
    expect(chain.seen).toEqual([{ t: 'pong', id: 7 }]);
    expect(devices.seen).toEqual([
      { t: 'opened', windowId: 'instrument', channel: route, reports: false },
      { t: 'message', channel: route, payload: hello },
    ]);
  });
  chain.host.postMessage({ t: 'device', channel: route, payload: configure });
  await until(() => expect(peer.controls[0]?.meta).toEqual(configure));
  peer.signal({ type: 'ready' });
  await until(() => expect(devices.seen[2]).toEqual({ t: 'message', channel: route, configuration: 1, payload: { type: 'ready' } }));
  const block = { track: 0, t0: 512, frames: 2, bpm: 120, playing: true, direct: false };
  const job = { t: 'chain', id: 1, stages: [{ channel: route, events: [] }], block } as const;
  return { chain, devices, peer, attach, route, job };
}

it('orders controls before FLOW work and forwards only the final validated PCM', async () => {
  const { chain, devices, peer, route, job } = await combined();
  const control = { type: 'state.set', state: { gain: 0.75 } };
  chain.host.postMessage({ t: 'device', channel: route, payload: control });
  chain.host.postMessage(job);
  await peer.expectWork(1);
  expect(peer.messages.map(row => row.op)).toEqual([Op.Open, Op.Signal, Op.Signal, Op.Work]);
  expect(peer.controls[1]?.meta).toEqual(control);
  expect(peer.work[0]).toMatchObject({
    start: 512, count: 2, outputBytes: 16, meta: { bpm: 120, playing: true, events: [] },
  });
  const pcm = Float32Array.of(0.75, 0.5, -1, 0.25);
  peer.reply(0, 0, { generation: 2 });
  peer.reply(0, 0, { data: new Uint8Array(pcm.buffer) });
  expect(pcm.byteLength).toBe(0);
  peer.reply(0, 0);
  await until(() => expect(chain.seen.slice(1)).toEqual([
    { t: 'done', id: 1, ms: [0.1], pcm: Float32Array.of(0.75, 0.5, -1, 0.25) },
  ]));
  expect(devices.seen).toHaveLength(3);
});

it('cancels the old control generation before replacement and ignores its stale reply', async () => {
  const { chain, attach, peer, job } = await combined();
  chain.host.postMessage(job);
  await peer.expectWork(1);
  const next = channel<WorkerHostMessage>();
  attach('wubl-sink-control', next.worker);
  await until(() => expect(peer.messages.at(-1)).toMatchObject({ op: Op.Cancel, id: peer.work[0]!.id }));
  expect(chain.worker.onmessage).toBeNull();
  chain.worker.dispatchEvent(new MessageEvent('message', { data: { t: 'ping', id: 11 } }));
  next.host.postMessage({ t: 'ping', id: 8 });
  next.host.postMessage({ ...job, id: 2 });
  await peer.expectWork(2);
  peer.reply(0, 1);
  peer.reply(1, 0.25);
  await until(() => expect(next.seen).toEqual([
    { t: 'pong', id: 8 },
    { t: 'done', id: 2, ms: [0.1], pcm: new Float32Array(4).fill(0.25) },
  ]));
  const last = channel<WorkerHostMessage>();
  attach('wubl-sink-control', last.worker);
  expect(next.worker.onmessage).toBeNull();
  last.host.postMessage({ t: 'ping', id: 9 });
  await until(() => expect(last.seen).toEqual([{ t: 'pong', id: 9 }]));
  expect(chain.seen).toEqual([{ t: 'pong', id: 7 }]);
});

it.each(['sink', 'device'])('cancels in-flight work when configured over the private %s control', async control => {
  const { chain, devices, peer, route, job } = await combined();
  chain.host.postMessage(job);
  await peer.expectWork(1);
  const link = control === 'sink' ? chain : devices;
  link.host.postMessage({ t: 'device', channel: route, payload: configure });
  await until(() => expect(peer.messages.slice(-2)).toMatchObject([
    { op: Op.Cancel, id: peer.work[0]!.id },
    { op: Op.Signal, meta: configure },
  ]));
  // The sink invalidates a whole chain. The device port can identify the pending stage.
  const retired = { t: 'done', id: 1, ms: [], error: 'processor reconfigured', ...(control === 'device' && { stage: 0 }) };
  await until(() => expect(chain.seen[1]).toEqual(retired));
  peer.reply(0, 0.75);
  peer.signal({ type: 'ready' });
  await until(() => expect(devices.seen[3]).toEqual({ t: 'message', channel: route, configuration: 2, payload: { type: 'ready' } }));
  chain.host.postMessage({ ...job, id: 2, block: { ...job.block, t0: 1024 } });
  await peer.expectWork(2);
  peer.reply(1, -0.5);
  await until(() => expect(chain.seen.slice(1)).toEqual([
    retired, { t: 'done', id: 2, ms: [0.1], pcm: new Float32Array(4).fill(-0.5) },
  ]));
});

it('retires dependent jobs on revocation and closes a corrupted host control', async () => {
  const { chain, peer, job, devices, route } = await combined();
  chain.host.postMessage(job);
  await peer.expectWork(1);
  peer.close();
  await until(() => expect(chain.seen[1]).toEqual({ t: 'done', id: 1, ms: [], error: 'channel closed' }));
  await until(() => expect(devices.seen[3]).toEqual({ t: 'closed', channel: route, reason: 'peer-closed' }));
  chain.worker.dispatchEvent(new MessageEvent('messageerror'));
  expect(chain.worker.onmessage).toBeNull();
});

it('retires a replaced device control and drops commands and replies on its old port', async () => {
  const { devices, attach, peer, route, chain, job } = await combined();
  chain.host.postMessage(job);
  await peer.expectWork(1);
  const next = channel<DeviceNotice>();
  attach('wubl-device-control', next.worker);
  await until(() => expect(peer.messages.at(-1)?.op).toBe(Op.Close));
  const stale = { t: 'device', channel: route, payload: { type: 'state.get', id: 'late' } };
  devices.worker.dispatchEvent(new MessageEvent('message', { data: stale }));
  peer.signal({ type: 'state', id: 'late', state: 42 });
  peer.reply(0);
  next.host.postMessage({ t: 'reopen', channel: route });
  await until(() => expect(next.seen).toEqual([
    { t: 'closed', channel: route, reason: 'Error: device flow no longer live' },
  ]));
  expect(peer.controls).toHaveLength(1);
  await until(() => expect(devices.seen.slice(3)).toEqual([{ t: 'disconnected' }]));
  await until(() => expect(chain.seen.at(-1)).toEqual({ t: 'done', id: 1, ms: [], error: 'channel closed' }));
});

it('refuses to reopen a processor while its configuration is uncertain', async () => {
  const { devices, peer, route } = await combined();
  devices.host.postMessage({ t: 'device', channel: route, payload: configure });
  await until(() => expect(peer.controls).toHaveLength(2));
  devices.host.postMessage({ t: 'reopen', channel: route });
  await until(() => expect(devices.seen.slice(3)).toEqual([
    { t: 'closed', channel: route, reason: 'Error: processor cannot resume' },
  ]));
  devices.host.postMessage({ t: 'close', channel: route });
  await until(() => expect(peer.messages.at(-1)?.op).toBe(Op.Close));
});

it('rejects a signal masquerading as a chain result before exposing any PCM', async () => {
  const { chain, devices, job, peer, route } = await combined();
  chain.host.postMessage(job);
  await peer.expectWork(1);
  peer.signal({ type: 'block', t0: 512, frames: 2, pcm: 'AAEAAQABAAE=' });
  await until(() => expect(devices.seen[3]).toEqual({
    t: 'closed', channel: route, reason: 'Unexpected wubl audio device signal',
  }));
  await until(() => expect(chain.seen.slice(1)).toEqual([{ t: 'done', id: 1, ms: [], error: 'channel closed' }]));
});
