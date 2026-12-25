import { afterEach, expect, it, vi } from 'vitest';
import type { FlowObserver, RuntimeWorkerSetupContext } from '@kehto/shell';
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

type Setup = (context: Pick<RuntimeWorkerSetupContext, 'onMediaPort'>) => Promise<{
  services: { flow: unknown };
  onNappletBound: (id: string, environment: { capabilities: { domains: string[] } }) => void;
}>;

// Exercise the real runtime adapter. Only the authenticated shell boundary is scripted here.
async function combined() {
  const scope = new EventTarget();
  vi.stubGlobal('self', scope);
  let sequence = 0;
  const pull = vi.fn(() => 'pull-' + ++sequence);
  const handle = { signal: vi.fn(() => true), cancel: vi.fn(() => true), close: vi.fn(() => true), pull };
  const open = vi.fn((_id: string, _offer: unknown, _observer: FlowObserver) => handle);
  const service = { open };
  const startRuntimeWorker = vi.fn<(_scope: EventTarget, setup: Setup) => void>();
  vi.doMock('@kehto/shell', () => ({ startRuntimeWorker, dedicatedWorkerScope: () => scope, createFlowService: () => service }));
  const chain = channel<WorkerHostMessage>(), devices = channel<DeviceNotice>(), ignored = channel<unknown>();
  duringLoad(() => {
    expect(startRuntimeWorker.mock.calls[0]?.[0]).toBe(scope);
    chain.host.postMessage({ t:'ping', id:7 });
  });
  await import('../src/runtime-sink-worker.ts');
  const setup = startRuntimeWorker.mock.calls[0]![1];
  const onMediaPort = vi.fn<RuntimeWorkerSetupContext['onMediaPort']>(register => {
    register('unrelated', ignored.worker);
    register('wubl-sink-control', chain.worker);
    return () => {};
  });
  const result = await setup({onMediaPort});
  expect(result.services.flow).toBe(service);
  expect(ignored.worker.onmessage).toBeNull();
  const attach = onMediaPort.mock.calls[0]![0];
  result.onNappletBound('instrument', {capabilities:{domains:['flow']}});
  attach('wubl-device-control', devices.worker);
  await vi.waitFor(() => {
    expect(chain.seen).toEqual([{ t:'pong',id:7 }]);
    expect(devices.seen[0]).toMatchObject({ t:'opened',windowId:'instrument' });
  });
  const opened = devices.seen[0]!;
  if (opened.t !== 'opened') throw new Error('device did not open');
  const block = { track:0,t0:512,frames:2,bpm:120,playing:true,direct:false };
  const job = {t:'chain',id:1,stages:[{channel:opened.channel,events:[]}],block} as const;
  return { chain, devices, handle, attach, observer:open.mock.calls[0]![2], route:opened.channel, job };
}

it('runs ordered signals and keyed FLOW pulls in the runtime and forwards only final PCM', async () => {
  const { chain, devices, handle, observer, route, job } = await combined();
  const signal = {type:'configure',encoding:'f32'};
  chain.host.postMessage({ t:'device', channel:route, payload:signal });
  chain.host.postMessage(job);
  await vi.waitFor(() => expect(handle.pull).toHaveBeenCalledOnce());
  expect(handle.signal).toHaveBeenCalledWith(signal);
  expect(handle.signal.mock.invocationCallOrder[0]).toBeLessThan(handle.pull.mock.invocationCallOrder[0]!);
  expect(handle.pull).toHaveBeenCalledWith(512, 2,
    {type:'render',t0:512,frames:2,bpm:120,playing:true,events:[]}, undefined);
  const pcm = Float32Array.of(0.75,0.5,-1,0.25);
  const payload = {type:'block',t0:512,frames:2,pcm};
  observer.onSignal?.(payload);
  observer.onResult({id:'stale',payload});
  expect(pcm.byteLength).toBe(16);
  observer.onResult({id:'pull-1',payload});
  expect(pcm.byteLength).toBe(0);
  observer.onResult({id:'pull-1',error:'duplicate'});
  await vi.waitFor(() => expect(chain.seen.slice(1)).toEqual([
    {t:'done',id:1,ms:[null],pcm:Float32Array.of(0.75,0.5,-1,0.25)},
  ]));
  expect(devices.seen).toHaveLength(1);
});

it('cancels the old control generation before replacement and ignores its stale reply', async () => {
  const { chain, handle, attach, observer, job } = await combined();
  chain.host.postMessage(job);
  await vi.waitFor(() => expect(handle.pull).toHaveBeenCalledOnce());
  const next = channel<WorkerHostMessage>();
  attach('wubl-sink-control', next.worker);
  expect(handle.cancel).toHaveBeenCalledExactlyOnceWith('pull-1','cancelled');
  next.host.postMessage({...job,id:2});
  await vi.waitFor(() => expect(handle.pull).toHaveBeenCalledTimes(2));
  observer.onResult({id:'pull-1',payload:{type:'block',t0:512,frames:2,pcm:new Float32Array(4)}});
  observer.onResult({id:'pull-2',error:'declined'});
  await vi.waitFor(() => expect(next.seen).toEqual([{t:'done',id:2,ms:[],error:'declined',stage:0}]));
  expect(chain.seen).toEqual([{t:'pong',id:7}]);
});

it('retires the dependent jobs on revocation and closes a corrupted host control', async () => {
  const { chain, handle, observer, job, devices } = await combined();
  chain.host.postMessage(job);
  await vi.waitFor(() => expect(handle.pull).toHaveBeenCalledOnce());
  observer.onClosed('revoked');
  await vi.waitFor(() => expect(chain.seen[1]).toEqual({t:'done',id:1,ms:[],error:'channel closed'}));
  expect(devices.seen[1]).toMatchObject({t:'closed',reason:'revoked'});
  chain.worker.dispatchEvent(new MessageEvent('messageerror'));
  expect(chain.worker.onmessage).toBeNull();
});

it('retires old handles when replacing device control and drops commands and replies from the old port', async () => {
  const { devices, attach, observer, handle, route, chain, job } = await combined();
  chain.host.postMessage(job);
  await vi.waitFor(() => expect(handle.pull).toHaveBeenCalledOnce());
  const next = channel<DeviceNotice>();
  attach('wubl-device-control', next.worker);
  expect(handle.close).toHaveBeenCalledOnce();
  const stale = { t: 'device', channel: route, payload: { type: 'reset' } };
  devices.worker.dispatchEvent(new MessageEvent('message', { data: stale }));
  observer.onSignal?.('late');
  observer.onResult({ id: 'pull-1', payload: { type:'block', t0:512, frames:2, pcm:new Float32Array(4) } });
  next.host.postMessage({ t: 'reopen', channel: route });
  await vi.waitFor(() => expect(next.seen).toEqual([
    { t: 'closed', channel: route, reason: 'Error: device flow no longer live' },
  ]));
  expect(handle.signal).not.toHaveBeenCalled();
  expect(devices.seen).toEqual([
    expect.objectContaining({ t: 'opened', channel: route }),
    { t: 'disconnected' },
  ]);
  expect(chain.seen.at(-1)).toEqual({t:'done',id:1,ms:[],error:'channel closed'});
});

it('does not offer a fresh generation when the old flow refuses retirement', async () => {
  const { devices, handle, route } = await combined();
  handle.close.mockReturnValueOnce(false);
  devices.host.postMessage({ t: 'reopen', channel: route });
  await vi.waitFor(() => expect(devices.seen[1]).toEqual({
    t: 'closed', channel: route, reason: 'Error: device flow could not be retired',
  }));
  expect(handle.close).toHaveBeenCalledOnce();
});
