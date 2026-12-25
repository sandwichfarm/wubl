import { vi } from 'vitest';

// Keep both MessagePorts and the production worker handler. Only replace
// the worker thread boundary so the test can inspect starts and failures.
export async function installWasmWorker() {
  const scope = { onmessage: (_: MessageEvent) => { throw new Error('worker not started'); } };
  vi.stubGlobal('self', scope);
  await import('../src/verification-worker.ts');
  const workers: LocalWorker[] = [];
  class LocalWorker extends EventTarget {
    terminate = vi.fn();
    constructor() { super(); workers.push(this); }
    postMessage(data: null, ports: MessagePort[]) {
      scope.onmessage(new MessageEvent('message', { data, ports }));
    }
  }
  vi.stubGlobal('Worker', LocalWorker);
  return workers;
}
