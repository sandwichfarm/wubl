import { expect, it } from 'vitest';
import { latencyHint } from '../src/audio/backend.ts';

it('requests a smaller Web Audio buffer only when selected for synchronous DSP', () => {
  for (const search of ['', '?dsp=sync', '?dsp=pool&dspBuffer=128', '?dspBuffer=128', '?dsp=sync&dspBuffer=0'])
    expect(latencyHint(search)).toBe('interactive');
  expect(latencyHint('?dsp=sync&dspBuffer=128')).toBe(128 / 48000);
  expect(latencyHint('?dsp=sync&dspBuffer=256')).toBe(256 / 48000);
});
