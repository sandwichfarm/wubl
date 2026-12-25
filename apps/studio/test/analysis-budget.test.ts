import { expect, it } from 'vitest';
import { SAMPLE_RATE as SR } from '@wubl/engine';
import { loudness, spectrum, stereo } from '../src/analysis/audio.ts';
import { analysisClip } from './fixtures/analysis-stereo.ts';

it('loudness + spectrum + stereo of 30 s stereo is fast', () => {
  const pcm = analysisClip();
  const t = performance.now();
  loudness(pcm, SR); spectrum(pcm, SR); stereo(pcm);
  const ms = performance.now() - t;
  console.log(`analysis of 30 s stereo: ${ms.toFixed(0)} ms`);
  expect(ms).toBeLessThan(1500);
});
