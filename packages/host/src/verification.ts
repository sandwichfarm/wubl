import type { Event as NostrEvent } from 'nostr-tools';
import { verifyInWasm, type ReadBlob, type Verified } from './verification-wasm.ts';

type Reply = Verified | { error: string } | { get: string; servers: string[] };
let worker: Worker | undefined;

// Match the process limit in apps/desktop/verification.cjs. A helper stays
// occupied while its caller reads each file, including slow network bodies.
const NATIVE_LIMIT = 4;
const nativeStarts = new Set<Promise<boolean>>();

function browserWorker(): Worker | undefined {
  if (typeof Worker === 'undefined') return;
  try {
    worker ??= new Worker(new URL('./verification-worker.ts', import.meta.url), { type: 'module', name: 'wubl-verification' });
    return worker;
  } catch {
    // Some embedded browsers expose Worker but forbid creating one. Use the same local Wasm directly.
  }
}

const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function parseReply(data: string | Reply): Reply {
  // The native helper writes a JSON line. Parse it here, outside Electron's main process.
  const reply: Record<string, unknown> = typeof data === 'string' ? JSON.parse(data) : data;
  if (reply && typeof reply === 'object') {
    const { error, get, servers, hash, title, dTag, html } = reply;
    if (typeof error === 'string') return { error };
    if (isHash(get) && Array.isArray(servers) && servers.every(s => typeof s === 'string')) return { get, servers };
    if (isHash(hash) && typeof title === 'string' && typeof dTag === 'string' && typeof html === 'string') {
      return { hash, title, dTag, html };
    }
  }
  throw new Error('invalid publication verifier response');
}

/**
 * The trusted host supplies blobs through a private channel and
 * the caller receives no artifact until every signed file has passed.
 */
export async function verifyPublication(event: NostrEvent, read: ReadBlob): Promise<Verified> {
  const wire = JSON.stringify(event);
  if (typeof window === 'undefined') return verifyInWasm(wire, read);
  if ('wublVerification' in window && window.wublVerification === true) {
    // At capacity, wait only for a helper's first blob request or exit. If
    // it exits before asking for bytes, try the released native slot. A
    // missing helper or a refusal must never trigger a retry in Wasm.
    while (nativeStarts.size >= NATIVE_LIMIT) {
      if (await Promise.race(nativeStarts)) break;
    }
    if (nativeStarts.size < NATIVE_LIMIT) return verifyNatively(wire, read);
  }
  const backend = browserWorker();
  return backend ? exchange(wire, read, backend) : verifyInWasm(wire, read);
}

async function verifyNatively(wire: string, read: ReadBlob): Promise<Verified> {
  let started!: (reading: boolean) => void;
  const first = new Promise<boolean>(resolve => { started = resolve; });
  nativeStarts.add(first);
  try {
    return await exchange(wire, (hash, servers) => {
      started(true);
      return read(hash, servers);
    });
  } finally {
    nativeStarts.delete(first);
    started(false);
  }
}

function exchange(wire: string, read: ReadBlob, backend?: Worker): Promise<Verified> {
  const { port1: port, port2 } = new MessageChannel();
  if (backend) backend.postMessage(null, [port2]);
  else window.postMessage({ type: 'wubl.verify.attach' }, window.location.origin, [port2]);
  return new Promise<Verified>((resolve, reject) => {
    const finish = (result: Verified | Error) => {
      port.removeEventListener('close', interrupted);
      backend?.removeEventListener('error', failed);
      port.close();
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    const interrupted = () => finish(new Error('publication verifier stopped'));
    const failed = () => {
      if (backend && worker === backend) {
        backend.terminate();
        worker = undefined;
      }
      interrupted();
    };
    backend?.addEventListener('error', failed);
    port.addEventListener('close', interrupted);
    port.onmessageerror = interrupted;
    port.onmessage = async ({ data }: MessageEvent<string | Reply>) => {
      try {
        const reply = parseReply(data);
        if ('error' in reply) finish(new Error(reply.error));
        else if ('get' in reply) port.postMessage(await read(reply.get, reply.servers));
        else finish(reply);
      } catch (error) {
        const cause = error instanceof Error ? error : new Error(String(error));
        port.postMessage({ error: cause.message });
        finish(cause);
      }
    };
    port.postMessage(wire);
  });
}
