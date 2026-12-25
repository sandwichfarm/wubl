import { B, harness } from '@wubl/device/conformance';
import { expect, it, vi } from 'vitest';
import { defineFx, defineSynth } from '../src/module.ts';

const t1 = ['q', 'w', 'e', 'r'] as const;
const panel = {
  name: 'test', surface: { w: 480, h: 240 }, t1,
  params: t1.map(id => ({ id, name: id, min: 0, max: 1, default: 0 })),
};

// A plain oscillator makes pitch observable in the rendered stereo blocks,
// including the return to a held note that never receives a second note-on.
const tone = defineSynth({
  ...panel,
  create: rate => ({
    param: vi.fn(),
    voice() {
      let phase = 0;
      return {
        start(_velocity, _hz, retrigger) { if (retrigger) phase = 0; },
        tick(hz, out) { phase += 2 * Math.PI * hz / rate; out.fill(Math.sin(phase)); },
      };
    },
  }),
});

function cycles(pcm: Float32Array) {
  let count = 0;
  for (let i = 2; i < pcm.length; i += 2) if (pcm[i - 2]! <= 0 && pcm[i]! > 0) count++;
  return count;
}

it.each([1, 2, 3])('mode %i falls back to the last key still held and releases it cleanly', mode => {
  const h = harness(tone);
  h.render([
    { kind: 'param', id: 'mode', value: mode, t: 0 },
    { kind: 'param', id: 'rel', value: 0, t: 0 },
    { kind: 'on', note: 57, vel: 0.8, t: 0 },
    { kind: 'on', note: 69, vel: 0.8, t: 40 },
    { kind: 'on', note: 81, vel: 0.8, t: 80 },
  ]);
  const release = (note: number) => h.render([{ kind: 'off', note, t: h.t }]);
  // 512 frames at 48 kHz contain about 9 cycles of A5 or 2 cycles of A3.
  expect([9, 10]).toContain(cycles(release(69)));
  expect([9, 10]).toContain(cycles(release(69))); // A duplicate note-off must also leave A5 playing.
  expect([2, 3]).toContain(cycles(release(81)));
  release(57);
  expect(h.render().every(sample => sample === 0)).toBe(true);
});

it('forwards a mid-block panic to the effect so a ringing tail stops at that exact frame', () => {
  let tail = 0;
  const h = harness(defineFx({
    ...panel,
    create: () => ({
      param: vi.fn(),
      wet(out, input, start, frames) {
        for (let i = start; i < start + frames; i++) {
          tail = input[2 * i]! + tail * 0.99;
          out[2 * i] = out[2 * i + 1] = tail;
        }
      },
      panic() { tail = 0; },
    }),
  }));
  const input = new Float32Array(2 * B);
  input[0] = 1;
  const pcm = h.render([{ kind: 'panic', t: 100 }], input);
  expect(pcm[199]).toBeGreaterThan(0.3);
  expect(pcm.subarray(200).every(sample => sample === 0)).toBe(true);
  expect(h.render().every(sample => sample === 0)).toBe(true);
});
