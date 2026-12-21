import { describe, expect, it } from 'vitest';
import { encodeWav } from '@wubl/engine';
import { makeAttachment } from '../src/analysis/render-attachment.ts';
import { spectrogramPng } from '../src/analysis/png.ts';

const sampleRate = 48000;
const pcm = new Float32Array([1, 0, 0, 0, 0.125, -0.5, 0.25, 0.5, -0.375, 0.5, -1, 1, 0.5, 1]);
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

describe('render attachments', () => {
  it('encodes the original stereo frames and dither', async () => {
    const data = await makeAttachment({ kind: 'stereo', pcm, sampleRate });
    expect(data).toBe(base64(encodeWav(pcm, sampleRate, 's16')));
  });

  it.each([
    { step: 2, mono: [0.25, 0.09375, 0.03125] },
    { step: 3, mono: [0.3125 / 3, 0.4375 / 3] },
  ] as const)('averages $step mono frames and drops an incomplete final group', async ({ step, mono }) => {
    const data = await makeAttachment({ kind: 'mono', step, pcm, sampleRate });
    const expected = new Float32Array(mono.flatMap(x => [x, x]));
    expect(data).toBe(base64(encodeWav(expected, sampleRate / step, 's16')));
  });

  it('draws bar numbers at the starts of bars, excluding the final boundary', async () => {
    const data = await makeAttachment({ kind: 'spectrogram', pcm, sampleRate, bars: [0, 4, 7], firstBar: 9 });
    const png = await spectrogramPng(pcm, sampleRate, { marks: [{ frame: 0, label: '9' }, { frame: 4, label: '10' }] });
    expect(data).toBe(base64(png));
  });
});
