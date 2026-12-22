import { afterEach, expect, it, vi } from 'vitest';
import type { HostWorkerMessage, WorkerHostMessage } from '../src/worker-protocol.ts';

const ports: MessagePort[] = [];
function channel() {
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  return { host: port1, worker: port2 };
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

it('queues the first attach and PCM send in order, then switches to direct dispatch', async () => {
  const { host, worker } = channel();
  const inputs: unknown[] = [];
  host.onmessage = event => inputs.push(event.data);
  const scope = {
    onmessage: null as null | ((event: MessageEvent<HostWorkerMessage>) => void),
    postMessage: vi.fn<(reply: WorkerHostMessage, options: StructuredSerializeOptions) => void>(),
  };
  vi.stubGlobal('self', scope);
  const send = (data: HostWorkerMessage) => scope.onmessage!(new MessageEvent('message', { data }));
  const input = Float32Array.of(0.5, -0.75, 0, 1);
  const payload = { type: 'render', input };
  duringLoad(() => {
    send({ t: 'attach', sink: 1, port: worker });
    send({ t: 'send', sink: 1, message: { payload } });
    send({ t: 'ping', id: 2 });
    expect(scope.postMessage).not.toHaveBeenCalled();
    expect(input.byteLength).toBe(16);
  });
  await import('../src/sink-worker.ts');
  expect(input.byteLength).toBe(0);
  send({ t: 'ping', id: 3 });
  expect(scope.postMessage.mock.calls).toEqual([2, 3].map(id => [{ t: 'pong', id }, { transfer: [] }]));
  await vi.waitFor(() => expect(inputs).toEqual([{ payload: {
    type: 'render', input: Float32Array.of(0.5, -0.75, 0, 1),
  } }]));
});

it('preserves independent runtime control ports through startup and ignores other traffic', async () => {
  const scope = new EventTarget();
  const startRuntimeWorker = vi.fn();
  vi.stubGlobal('self', scope);
  vi.doMock('@kehto/shell', () => ({ startRuntimeWorker }));
  const emit = (data: unknown) => scope.dispatchEvent(new MessageEvent('message', { data }));
  const ignored = channel();
  const replies: WorkerHostMessage[][] = [];
  const attach = (id: number) => {
    const { host, worker } = channel();
    const seen: WorkerHostMessage[] = [];
    replies.push(seen);
    host.onmessage = event => seen.push(event.data);
    emit({ t: 'media-port', name: 'wubl-sink-control', port: worker });
    host.postMessage({ t: 'ping', id });
  };
  duringLoad(() => {
    expect(startRuntimeWorker).toHaveBeenCalledWith(scope);
    emit(null);
    emit({ t: 'media-port', name: 'unrelated', port: ignored.worker });
    emit({ t: 'media-port', name: 'wubl-sink-control', port: {} });
    attach(7);
    attach(8);
  });
  await import('../src/runtime-sink-worker.ts');
  attach(9);
  await vi.waitFor(() => expect(replies).toEqual([7, 8, 9].map(id => [{ t: 'pong', id }])));
  expect(ignored.worker.onmessage).toBeNull();
});
