import { expect, it } from 'vitest';
import { B, harness } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

it('honours the last tempo division requested while another tap is fading in', () => {
  const h = harness(definition);
  h.send({ type: 'state.set', state: { params: { time: 3, mix: 100, fdbk: 0, ping: 0 } } });
  const impulse = new Float32Array(2 * B);
  impulse[0] = 1;
  const echoes: number[] = [];
  // A quarter, then an eighth, then a sixteenth, all within the first 40 ms crossfade.
  while (h.t < 24001) {
    const start = h.t;
    const pcm = h.render(start < 2 * B ? [{ t: start + 113, kind: 'param', id: 'time', value: start === 0 ? 1 : 0 }] : [],
      start === 0 ? impulse : undefined);
    for (let i = 0; i < pcm.length; i++) if (pcm[i] !== 0) echoes.push(start * 2 + i);
  }
  // 120 BPM at 48 kHz is 6,000 frames per sixteenth. No right-channel or superseded echoes.
  expect(echoes).toEqual([2 * 6000]);
});
