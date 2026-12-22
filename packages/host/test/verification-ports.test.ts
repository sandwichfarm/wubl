import { afterEach, expect, it, vi } from 'vitest';
import vectors from '../../../rust/verification/tests/publications.json';
import { verifyPublication } from '../src/verification.ts';
import * as wasm from '../src/verification-wasm.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const { event, files, expected } = vectors[0]!;

it('uses the same local Wasm when a browser lacks workers or denies worker creation', async () => {
  const read = vi.fn(async () => new Uint8Array(files[0]!.bytes));
  // Named elements can become properties of window. Only the exact native bridge flag is trusted.
  vi.stubGlobal('window', { wublVerification: {} });
  vi.stubGlobal('Worker', undefined);
  await expect(verifyPublication(event, read)).resolves.toEqual(expected);
  vi.stubGlobal('Worker', class { constructor() { throw new Error('workers disabled'); } });
  await expect(verifyPublication(event, read)).resolves.toEqual(expected);
  await expect(verifyPublication({ ...event, content: 'changed' }, read)).rejects.toThrow(/signature/);
  expect(read).toHaveBeenCalledTimes(2);
});

it('uses a single Wasm worker with independent ports and rejects every pending request if it fails', async () => {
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
  vi.stubGlobal('window', {});
  const read = vi.fn(async () => new Uint8Array(files[0]!.bytes));
  const results = await Promise.all([verifyPublication(event, read), verifyPublication(event, read)]);
  expect(results).toEqual([expected, expected]);
  expect(workers).toHaveLength(1);
  expect(read).toHaveBeenCalledWith(files[0]!.sha256, ['https://blobs.invalid///']);
  const offline = async () => { throw Error('local copy missing'); };
  await expect(verifyPublication(event, offline)).rejects.toThrow('local copy missing');
  await expect(verifyPublication({ ...event, content: 'changed' }, read)).rejects.toThrow(/signature/);
  expect(read).toHaveBeenCalledTimes(2);
  const loadFailure = vi.spyOn(wasm, 'verifyInWasm').mockRejectedValueOnce('wasm initialization failed');
  await expect(verifyPublication(event, read)).rejects.toThrow('wasm initialization failed');
  loadFailure.mockRestore();
  const pending = [verifyPublication(event, read), verifyPublication(event, read)];
  workers[0]!.dispatchEvent(new Event('error'));
  for (const result of pending) await expect(result).rejects.toThrow(/verifier stopped/);
  expect(workers[0]!.terminate).toHaveBeenCalledOnce();
});

function desktop(serve: (port: MessagePort) => void) {
  const origin = 'https://studio.invalid';
  vi.stubGlobal('window', {
    location: { origin }, wublVerification: true,
    postMessage(message: object, targetOrigin: string, [port]: [MessagePort]) {
      expect(message).toEqual({ type: 'wubl.verify.attach' });
      expect(targetOrigin).toBe(origin);
      serve(port);
    },
  });
}

it('keeps transport in the trusted host and accepts the native verdict over its own port', async () => {
  const blob = new Uint8Array(files[0]!.bytes);
  desktop(port => {
    port.onmessage = ({ data }) => {
      expect(JSON.parse(data)).toEqual(event);
      port.onmessage = ({ data }) => {
        expect(data).toEqual(blob);
        port.postMessage(JSON.stringify({ ...expected, extra: 'ignored' }));
        port.close();
      };
      port.postMessage(JSON.stringify({ get: expected.hash, servers: ['https://blobs.invalid'] }));
    };
  });
  const read = vi.fn(async () => blob);
  await expect(verifyPublication(event, read)).resolves.toEqual(expected);
  expect(read).toHaveBeenCalledWith(expected.hash, ['https://blobs.invalid']);
});

it('does not retry after native rejection, malformed metadata, a dropped port or a failed read', async () => {
  const read = vi.fn(async () => new Uint8Array());
  for (const [reply, message] of [
    [{ error: 'invalid signature' }, 'invalid signature'],
    [{ hash: 'untrusted' }, 'invalid publication verifier response'],
    [{ get: 'untrusted' }, 'invalid publication verifier response'],
    [{ get: [expected.hash], servers: [] }, 'invalid publication verifier response'],
    [{ get: expected.hash, servers: [false] }, 'invalid publication verifier response'],
    ['null', 'invalid publication verifier response'],
    ['123', 'invalid publication verifier response'],
    [null, 'publication verifier stopped'],
  ] as const) {
    desktop(port => {
      port.onmessage = () => {
        if (reply) port.postMessage(reply);
        port.close();
      };
    });
    await expect(verifyPublication(event, read)).rejects.toThrow(message);
  }
  expect(read).not.toHaveBeenCalled();
  desktop(port => {
    port.onmessage = () => {
      port.onmessage = () => port.close();
      port.postMessage({ get: expected.hash, servers: [] });
    };
  });
  await expect(verifyPublication(event, () => Promise.reject('missing bytes'))).rejects.toThrow('missing bytes');
});
