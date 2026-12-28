// A four-voice patch and a local transferable round trip, off the audio and UI threads.
// This proxy excludes port queues, security validation, guest execution and actual mixer delivery.
import { referencePatch } from '@wubl/device-poly/calibration';

self.onmessage = ({ data: { sampleRate, frames } }) => {
  const patch = referencePatch(sampleRate, frames);
  const measure = (work: () => void, duration: number) => {
    const start = performance.now();
    let n = 0;
    do {
      for (let i = 0; i < 8; i++) work();
      n += 8;
    } while (n < 16384 && performance.now() - start < duration);
    return (performance.now() - start) / n;
  };
  measure(patch.render, 40);
  const poly = measure(patch.render, 120);
  let input = new Float32Array(frames * 2);
  const transport = measure(() => {
    const sent = structuredClone({ type: 'render', t0: patch.frame, frames, events: [], input }, { transfer: [input.buffer] });
    input = structuredClone({ type: 'block', t0: sent.t0, frames, pcm: sent.input }, { transfer: [sent.input.buffer] }).pcm;
  }, 40);
  self.postMessage({ poly, transport });
};
