import type { Event as NostrEvent } from 'nostr-tools';
import { verifyInWasm, type ReadBlob, type Verified } from './verification-wasm.ts';

type Reply = Verified | { error: string } | { get: string; servers: string[] };
let worker: Worker | undefined;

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
  const browser = typeof window !== 'undefined';
  const native = browser && 'wublVerification' in window && window.wublVerification === true;
  const backend = browser && !native ? browserWorker() : undefined;
  if (!native && !backend) return verifyInWasm(wire, read);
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
