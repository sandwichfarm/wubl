import { afterEach, describe, expect, it, vi } from 'vitest';
import { compiledEngine } from '../src/generated/engine.js';

class Dedicated extends EventTarget implements Worker {
  onerror = null;
  onmessage = null;
  onmessageerror = null;
  postMessage() { throw new Error('Jobs and the engine channel must remain separate'); }
  terminate() { throw new Error('Unexpected shutdown'); }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function host() {
  const { engineWorker, initializeEngine } = await import('../src/worker.ts');
  const worker = new Dedicated();
  expect(engineWorker(worker)).toBe(worker);
  vi.stubGlobal('document', {});
  const load = vi.fn(async () => {});
  await initializeEngine(load, compiledEngine);
  expect(load).toHaveBeenCalledWith(undefined);
  vi.stubGlobal('document', undefined);
  return { worker: engineWorker(worker), initializeEngine };
}

describe('sharing an instantiated engine with workers', () => {
  it.each(['document', 'module'])('consumes the %s engine request exactly once', async source => {
    const early = source === 'document';
    const { initializeEngine, prepareEngine } = await import('../src/worker.ts');
    const response = new Response();
    vi.stubGlobal('document', {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    prepareEngine(early ? Promise.resolve(response) : undefined);
    prepareEngine();
    expect(fetch).toHaveBeenCalledTimes(early ? 0 : 1);
    const load = vi.fn(async () => {});
    await initializeEngine(load, compiledEngine);
    expect(load).toHaveBeenCalledExactlyOnceWith({ module_or_path: response });
    await initializeEngine(load, compiledEngine);
    expect(load).toHaveBeenLastCalledWith(undefined);
  });

  it('lets the streaming loader retry a transport failure during preparation', async () => {
    const { initializeEngine, prepareEngine } = await import('../src/worker.ts');
    vi.stubGlobal('document', {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('interrupted')));
    prepareEngine();
    const load = vi.fn(async () => {});
    await initializeEngine(load, compiledEngine);
    expect(load).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('passes compiled code over the reply port without disturbing worker jobs', async () => {
    const { worker, initializeEngine } = await host();
    const jobs: unknown[] = [];
    worker.addEventListener('message', event => jobs.push(event.data));
    const dispatch = (data: string, ports: MessagePort[] = []) => {
      worker.dispatchEvent(new MessageEvent('message', { data, ports }));
    };
    dispatch('ready');
    dispatch('wubl:engine-module');
    vi.stubGlobal('self', {
      name: 'wubl-render',
      postMessage(data: string, { transfer }: { transfer: MessagePort[] }) { dispatch(data, transfer); },
    });
    let shared: WebAssembly.Module | Response | undefined;
    await initializeEngine(async input => { shared = input?.module_or_path; }, compiledEngine);
    if (!(shared instanceof WebAssembly.Module)) throw Error('Expected compiled code');
    expect(WebAssembly.Module.exports(shared)).toEqual(WebAssembly.Module.exports(compiledEngine()));
    expect(shared).not.toBe(compiledEngine());
    dispatch('done');
    expect(jobs).toEqual(['ready', 'wubl:engine-module', 'done']);
  });

  it('asks the worker to fetch its asset if cloning the code fails', async () => {
    const { worker } = await host();
    const { port1, port2 } = new MessageChannel();
    const post = vi.spyOn(port1, 'postMessage').mockImplementationOnce(() => {
      throw new DOMException('Agent cluster boundary', 'DataCloneError');
    });
    const answer = new Promise(resolve => { port2.onmessage = event => resolve(event.data); });
    worker.dispatchEvent(new MessageEvent('message', { data: 'wubl:engine-module', ports: [port1] }));
    expect(await answer).toBeNull();
    expect(post).toHaveBeenCalledTimes(2);
    port2.close();
  });

  it.each(['declined', 'unreadable', 'timeout', 'standalone'])('loads the asset for a %s response', async mode => {
    const { initializeEngine } = await import('../src/worker.ts');
    vi.useFakeTimers();
    const channel = new MessageChannel();
    vi.stubGlobal('MessageChannel', class { port1 = channel.port1; port2 = channel.port2; });
    const send = vi.fn();
    vi.stubGlobal('self', { name: mode === 'standalone' ? '' : 'wubl-sink', postMessage: send });
    const load = vi.fn(async () => {});
    const ready = initializeEngine(load, compiledEngine);
    if (mode === 'timeout') vi.advanceTimersByTime(1000);
    if (mode === 'declined') channel.port1.dispatchEvent(new MessageEvent('message', { data: null }));
    if (mode === 'unreadable') channel.port1.dispatchEvent(new MessageEvent('messageerror'));
    await ready;
    expect(send).toHaveBeenCalledTimes(mode === 'standalone' ? 0 : 1);
    expect(load).toHaveBeenCalledWith(undefined);
    channel.port1.close();
    channel.port2.close();
  });
});
