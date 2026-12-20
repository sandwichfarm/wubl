import { FRAMES, WasmChain, type Modules, type Events, type Stage } from '../../../../../experiments/dsp-wasm/host/chain.ts';

import { WasmKernelPool } from '../../../../../experiments/dsp-wasm/host/kernel.ts';

interface Launch { modules: Modules; sampleRate: number; control: MessagePort; mixer: MessagePort; transfer: boolean }
type Request = { token: number; track: number } & (
  | { type: 'configure'; stages: Stage[] }
  | { type: 'render'; t0: number; frames: number; events: Events; input?: Float32Array; direct: boolean; pcmToken?: number }
  | { type: 'close' }
);

// The Studio supplies two independent, trusted channels. No port or executable is accepted from a device.
self.onmessage = ({ data: { modules, sampleRate, control, mixer, transfer } }: MessageEvent<Launch>) => {
  const pool = new WasmKernelPool(modules, sampleRate);
  const scratch = new Float32Array(FRAMES * 2);
  const discard = (token: number) => { chains.get(token)?.chain.close(); chains.delete(token); };
  const chains = new Map<number, { chain: WasmChain; next: number; track: number }>();
  control.onmessage = ({ data: m }: MessageEvent<Request>) => {
    const { token, track } = m;
    try {
      if (m.type === 'close') { discard(token); return; }
      if (m.type === 'configure') {
        if (chains.size >= 128 || chains.has(token)) throw Error('DSP worker at capacity or duplicate token');
        chains.set(token, { chain: new WasmChain(m.stages, modules, sampleRate, pool), next:0, track });
        control.postMessage({ t: 'dspReady', token, track });
        return;
      }
      const route = chains.get(token);
      if (!route || route.track !== track || m.frames !== FRAMES || !Number.isSafeInteger(m.t0) || m.t0 < route.next) {
        throw Error('Invalid or out-of-order render request');
      }
      const { chain } = route;
      route.next = m.t0 + FRAMES;
      const borrowed = chain.render(m.t0, m.events, m.input);
      // Electron clones synchronously. A bounded scratch avoids cloning the whole WASM memory.
      const pcm = m.direct && !transfer ? scratch : borrowed.slice();
      if (pcm === scratch) scratch.set(borrowed);
      const reply = { type: 'block', t: 'dspDone', track, token, t0: m.t0, frames: FRAMES, ms: chain.ms };
      if (m.direct) {
        // Electron MessagePortMain decodes transferred ArrayBuffers as null. Its IPC hop needs a clone.
        mixer.postMessage({ t: 'blk', track, t0: m.t0, data: pcm, token: m.pcmToken }, transfer ? [pcm.buffer] : []);
        control.postMessage(reply);
      } else control.postMessage({ ...reply, pcm }, [pcm.buffer]);
    } catch (error) {
      discard(token);
      control.postMessage({ t: 'dspFault', token, track, message: String(error) });
    }
  };
};
