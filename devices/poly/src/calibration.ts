import { definition } from './device.ts';

/** The fixed calibration workload. It takes no device source or song data. */
export function referencePatch(sampleRate: number, frames: number) {
  const synth = definition.create({ sampleRate, blockFrames: frames, samples: new Map() });
  for (const p of definition.params) synth.param!(p.id, p.default);
  for (const n of [48, 55, 60, 63]) synth.noteOn!(n, 0.8);
  const pcm = new Float32Array(frames * 2);
  const context = { sampleRate, frame: 0, bpm: 120, playing: true, input: null, sidechain: null };
  return {
    pcm,
    get frame() { return context.frame; },
    render() {
      pcm.fill(0);
      synth.render(pcm, 0, frames, context);
      context.frame += frames;
    },
  };
}
