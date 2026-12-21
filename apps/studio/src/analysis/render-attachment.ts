import { encodeWav, toMono } from '@wubl/engine';
import { spectrogramPng, toBase64 } from './png.ts';

type Source = { pcm: Float32Array; sampleRate: number };
export type AttachmentInput = Source & (
  | { kind: 'stereo' }
  | { kind: 'mono'; step: 2 | 3 }
  | { kind: 'spectrogram'; bars: readonly number[]; firstBar: number }
);

/** Average adjacent mono frames, duplicating each into the two channels of the WAV. */
function downsample(pcm: Float32Array, step: number) {
  const mono = toMono(pcm);
  const small = new Float32Array(Math.floor(mono.length / step) * 2);
  for (let i = 0, j = 0; j < small.length; i += step, j += 2) {
    let sum = 0;
    for (let k = 0; k < step; k++) sum += mono[i + k]!;
    small[j] = small[j + 1] = sum / step;
  }
  return small;
}

/** Finish the attachment, including conversion to base64, before handing it to the agent. */
export async function makeAttachment(input: AttachmentInput): Promise<string> {
  const { pcm, sampleRate } = input;
  if (input.kind === 'spectrogram') {
    const marks = input.bars.slice(0, -1).map((frame, i) => ({ frame, label: String(input.firstBar + i) }));
    return toBase64(await spectrogramPng(pcm, sampleRate, { marks }));
  }
  if (input.kind === 'mono') {
    return toBase64(encodeWav(downsample(pcm, input.step), Math.round(sampleRate / input.step)));
  }
  return toBase64(encodeWav(pcm, sampleRate));
}
