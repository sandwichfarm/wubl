// A real four-voice patch and a stereo effect send/return. Run entirely off the audio and UI threads.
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
  const transport = measure(() => {
    const sent = structuredClone({ type: 'render', t0: patch.frame, frames, events: [], input: patch.pcm });
    structuredClone({ type: 'block', t0: sent.t0, frames, pcm: sent.input });
  }, 40);
  self.postMessage({ poly, transport });
};
