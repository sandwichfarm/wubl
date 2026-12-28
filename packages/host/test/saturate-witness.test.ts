import { resolveObjectURL } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Worker as Thread, type Transferable as WorkerTransfer } from 'node:worker_threads';
import { afterEach, expect, it, vi } from 'vitest';
import { installGuest } from '@sandwichfarm/flow/guest';
import { decodeNative } from '@sandwichfarm/flow/native';
import type { Binding, Description } from '@sandwichfarm/flow/types';
import { mountWasm } from '@sandwichfarm/flow/wasm';
import { AUDIO_PROFILE, PROTOCOL_VERSION } from '@wubl/protocol';
import { FlowProcessor } from '../src/flow-processor.ts';
import { RenderSlot } from '../src/flow-queue.ts';
import { REVIEWED_EFFECT } from '../src/generated/device-policies.ts';
import { REVIEWED_COMPILED } from '../src/generated/compiled-policies.ts';

const frames = 512;
const rate = 48000;
type Kind = 'frame' | 'processor' | 'compiled' | 'through';
const sha = (source: string | Uint8Array) => createHash('sha256').update(source).digest('hex');

// Adapt only the browser Worker entry to a local thread. The actual generated
// worker still admits the pinned binary, operates its mailbox and owns its port.
class CompiledThread extends EventTarget {
  private readonly thread: Thread;
  constructor(url: string) {
    super();
    const script = `
      const { parentPort, workerData } = require('node:worker_threads')
      globalThis.postMessage = value => parentPort.postMessage(value)
      workerData.text().then(program => {
        new Function(program)()
        parentPort.once('message', data => globalThis.onmessage({ data }))
      })
    `;
    this.thread = new Thread(script, { eval: true, workerData: resolveObjectURL(url) });
    this.thread.on('message', data => this.dispatchEvent(new MessageEvent('message', { data })));
    this.thread.on('error', () => this.dispatchEvent(new Event('error')));
  }
  postMessage(data: unknown, transfer: WorkerTransfer[]) { this.thread.postMessage(data, transfer); }
  terminate() { void this.thread.terminate(); }
}

afterEach(() => vi.unstubAllGlobals());

function script(kind: 'frame' | 'processor'): string {
  if (kind === 'processor') {
    expect(sha(REVIEWED_EFFECT.source)).toBe(REVIEWED_EFFECT.applicationPin);
    return REVIEWED_EFFECT.source;
  }
  const file = new URL('../../../devices/fx-saturate/dist/device.html', import.meta.url);
  const html = readFileSync(file, 'utf8');
  expect(sha(html)).toBe(REVIEWED_EFFECT.documentPin);
  const body = html.match(/<script>([\s\S]*)<\/script>/)?.[1];
  if (!body) throw new Error('Missing Saturate script');
  return body;
}

async function bind(kind: Kind): Promise<Binding & { description?: Description }> {
  if (kind === 'compiled') {
    vi.stubGlobal('Worker', CompiledThread);
    const file = new URL('../../../flow-guests/dist/fx-saturate.wasm', import.meta.url);
    const bytes = new Uint8Array(readFileSync(file));
    const digest = sha(bytes);
    expect(digest).toBe(REVIEWED_COMPILED['fx-saturate']);
    return mountWasm({ bytes, digest, applicationPin: REVIEWED_COMPILED['fx-saturate'], onRevoked: vi.fn() });
  }
  const { port1, port2 } = new MessageChannel();
  const flow = installGuest(port2);
  if (kind === 'through') {
    flow.define({ type: 'hello', protocol: PROTOCOL_VERSION, profile: AUDIO_PROFILE, transport: 'flow',
      name: 'Through', role: 'effect', encodings: ['f32'], params: [], pages: [] }, {
      signal() { flow.signal({ type: 'ready' }); },
      process({ input, output }) { output.set(input); },
    });
  } else {
    new Function('globalThis', 'document', script(kind))({ flow }, kind === 'frame' ? new EventTarget() : undefined);
  }
  return { port: port1, dispose() { port1.close(); port2.close(); } };
}

class Pull extends RenderSlot {
  release = vi.fn();
}

// Snapshot the raw result before validation, leaving its bytes untouched.
// Only the production host owns the witness and decides whether to publish.
async function run(kind: Kind, exercise: (pull: typeof request, latency: number) => Promise<void>) {
  const guest = await bind(kind);
  const raw = new Map<number, Float32Array>();
  guest.port.addEventListener('message', event => {
    if (event.data instanceof ArrayBuffer) return;
    const record = decodeNative(event.data);
    raw.set(record.id, new Float32Array(record.data!.buffer).slice());
  });
  let answer = Promise.withResolvers<unknown>();
  const published: number[] = [];
  const host = new FlowProcessor({
    channel: 'test', windowId: 'regression', generation: 1, rate, native: true, scalarTempo: true,
    port: guest.port, description: guest.description,
  }, {
    open(hello) { answer.resolve(hello); },
    signal(message) { answer.resolve(message); },
    result(slot) { published.push(slot.ordinal); answer.resolve('published'); return true; },
    closed(reason) { answer.resolve(reason); },
    upload: vi.fn(),
  });
  let t0 = 0;
  async function request(input: Float32Array, dry = false) {
    const slot = new Pull();
    slot.t0 = t0;
    slot.frames = frames;
    const events = dry ? [{ t: t0, kind: 'param', id: 'mix', value: 0 }] : [];
    answer = Promise.withResolvers<unknown>();
    host.pull(slot, { type: 'render', t0, frames, bpm: 120, playing: true, events, input }, true);
    expect(input.byteLength).toBe(0);
    t0 += frames;
    const status = await answer.promise;
    const pcm = raw.get(slot.ordinal);
    if (!pcm) throw new Error('No guest result for ' + slot.ordinal + ' (' + String(status) + ')');
    expect(published.includes(slot.ordinal)).toBe(status === 'published');
    if (status === 'published') expect(slot.block?.pcm).toEqual(pcm);
    else expect(slot.block).toBeUndefined();
    return { status, pcm, witness: slot.bypass };
  }
  try {
    expect(await answer.promise).toMatchObject({ role: 'effect', name: kind === 'through' ? 'Through' : 'fx-saturate' });
    answer = Promise.withResolvers<unknown>();
    host.signal({ type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: rate, blockFrames: frames, channels: 2, encoding: 'f32' });
    expect(await answer.promise).toEqual({ type: 'ready' });
    const latency = host.resume().latency ?? 0;
    if (kind !== 'through') {
      expect(latency).toBe(21);
      // Start wet, then transition to internal MIX=0 and outlast the 960-frame ramp.
      for (const dry of [false, true, false]) {
        expect((await request(new Float32Array(frames * 2), dry)).status).toBe('published');
      }
    }
    await exercise(request, latency);
  } finally {
    host.close();
    guest.dispose();
  }
}

function impulse(at: number, peak: number) {
  const pcm = new Float32Array(frames * 2);
  pcm[at] = peak;
  return pcm;
}

it('accepts a hot main passed through at the same frame and channel', async () => {
  await run('through', async pull => {
    for (const [at, peak] of [[62, 5], [63, -5]] as const) {
      const result = await pull(impulse(at, peak));
      expect(result.status).toBe('published');
      expect(result.pcm).toEqual(impulse(at, peak));
      expect(result.witness?.getFloat32(at * 4, true)).toBe(peak);
    }
  });
});

for (const kind of ['frame', 'processor', 'compiled'] as const) {
  it(kind + ' admits an identical hot word at its current position only for that interval', async () => {
    await run(kind, async (pull, latency) => {
      // The first impulse arrives exactly where the second is on the bus.
      // Both values are identical. Its witness cannot authorize the next block.
      const start = 2 * (frames - 2 * latency);
      const arrival = start + 2 * latency;
      const input = impulse(start, 5);
      input[arrival] = 5;
      const first = await pull(input);
      expect(first.witness?.getFloat32(arrival * 4, true)).toBe(5);
      expect(first.status).toBe('published');
      expect(first.pcm).toEqual(impulse(arrival, 5));
      const next = await pull(new Float32Array(frames * 2));
      expect(next.witness).toBeUndefined();
      expect(next.pcm).toEqual(impulse(0, 5));
      expect(next.status).toBe('Invalid wubl audio sample value');
    });
  });

  it.each([[62, 5], [63, -5], [1022, -5], [1023, 5]])(
    kind + ' rejects the settled internal dry delay of sample %i at peak %i', async (at, peak) => {
      await run(kind, async (pull, latency) => {
        // A delayed sample exactly at the limit is legal without a witness.
        const channel = at % 2;
        const limit = Math.sign(peak) * 4;
        const edge = await pull(impulse(62 + channel, limit));
        expect(edge.status).toBe('published');
        expect(edge.witness).toBeUndefined();
        expect(edge.pcm).toEqual(impulse(62 + channel + 2 * latency, limit));

        let result = await pull(impulse(at, peak));
        expect(result.witness?.getFloat32(at * 4, true)).toBe(peak);
        const delayed = at + latency * 2;
        if (delayed >= frames * 2) {
          expect(result.status).toBe('published');
          expect(result.pcm.every(x => x === 0)).toBe(true);
          result = await pull(new Float32Array(frames * 2));
          expect(result.witness).toBeUndefined();
        } else {
          expect(result.witness?.getFloat32(delayed * 4, true)).toBe(0);
        }
        expect(result.pcm).toEqual(impulse(delayed % (frames * 2), peak));
        expect(result.status).toBe('Invalid wubl audio sample value');
      });
    },
  );
}
