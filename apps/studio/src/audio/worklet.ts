import workletUrl from '@wubl/worklet/mixer?worker&url';
import wasmUrl from '@wubl/worklet/mixer.wasm?url';

import type { AudioEvent } from './backend.ts';

async function compileMixer(download?: Promise<Response>) {
  const response = await (download ?? fetch(wasmUrl));
  if (!response.ok) throw Error(`Could not load the audio mixer (HTTP ${response.status})`);
  const bytes = await response.arrayBuffer();
  return { module: await WebAssembly.compile(bytes), bytes };
}

// Even a fast failure must wait for the backend to report it through RETRY.
function startMixer(download?: Promise<Response>) {
  return compileMixer(download).then(source => ({ source }), (error: unknown) => ({ error }));
}

let prepared: ReturnType<typeof startMixer> | undefined;
export function prepareMixer(download?: Promise<Response>) {
  prepared ??= startMixer(download);
}

async function takeMixer() {
  const first = prepared;
  prepared = undefined;
  if (!first) return compileMixer();
  const result = await first;
  if ('error' in result) throw result.error;
  return result.source;
}

function createNode(ctx: AudioContext, source: Awaited<ReturnType<typeof compileMixer>>) {
  const options = { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] };
  try {
    return new AudioWorkletNode(ctx, 'wubl-mixer', { ...options, processorOptions: { module: source.module } });
  } catch (error) {
    // Older implementations can clone bytes but not a WebAssembly.Module.
    // The fallback compiles synchronously in the constructor, before rendering.
    if (!(error instanceof DOMException) || error.name !== 'DataCloneError') throw error;
    return new AudioWorkletNode(ctx, 'wubl-mixer', { ...options, processorOptions: { bytes: source.bytes } });
  }
}

type Ready = { t: 'ready'; engine: string; version: number };

/** Connect only once the processor has initialized its fixed memory. A failed
 * processor cannot resume. Release it and use Studio's existing RETRY path. */
export async function connectMixer(ctx: AudioContext, receive: (event: AudioEvent) => void): Promise<AudioWorkletNode> {
  const [source] = await Promise.all([takeMixer(), ctx.audioWorklet.addModule(workletUrl)]);
  const node = createNode(ctx, source);
  return new Promise((resolve, reject) => {
    let ready = false;
    const timeout = setTimeout(() => fail('The audio mixer did not start'), 10_000);
    function fail(message: string) {
      clearTimeout(timeout);
      node.onprocessorerror = null;
      node.port.onmessage = null;
      node.port.onmessageerror = null;
      node.port.close();
      node.disconnect();
      if (ready) receive({ t: 'error', message });
      else reject(Error(message));
    }
    node.onprocessorerror = () => fail('The audio mixer stopped');
    node.port.onmessageerror = () => fail('The audio mixer connection failed');
    node.port.onmessage = ({ data }: MessageEvent<Ready | AudioEvent>) => {
      if (data.t !== 'ready') {
        if (ready) receive(data);
        return;
      }
      if (ready) return;
      if (data.engine !== 'rust' || data.version !== 1) {
        fail('Incompatible audio mixer');
        return;
      }
      try {
        node.connect(ctx.destination);
      } catch (error) {
        fail(String(error));
        return;
      }
      clearTimeout(timeout);
      ready = true;
      resolve(node);
    };
  });
}
