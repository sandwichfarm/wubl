import { expect, it } from 'vitest';
import { createDeviceCore, type DeviceEvent, type DeviceToShell } from '@wubl/device';
import { definition } from '../src/device.ts';

const frames = 4193;
const input = Float32Array.from({ length: frames * 2 }, (_, index) => {
  const frame = index >> 1;
  if (frame >= 2500 && frame < 3000) return 0;
  return index % 2 === 0 ? (frame * 73 % 129 - 64) / 57 : (frame * 47 % 89 - 44) / 39;
});
const initial = { wow: 70, flutter: 42, sat: 64, age: 21, hiss: 45, crush: 50, mix: 75 };
const events: DeviceEvent[] = [
  { t: 71, kind: 'param', id: 'wow', value: 100 },
  { t: 207, kind: 'param', id: 'flutter', value: 19 },
  { t: 522, kind: 'param', id: 'sat', value: 91 },
  { t: 599, kind: 'param', id: 'age', value: 84 },
  { t: 984, kind: 'param', id: 'mix', value: 0 },
  { t: 1107, kind: 'param', id: 'crush', value: 100 },
  { t: 1793, kind: 'panic' },
  { t: 1801, kind: 'param', id: 'mix', value: 91 },
  { t: 2538, kind: 'param', id: 'hiss', value: 100 },
  { t: 3511, kind: 'param', id: 'crush', value: 0 },
];

function render(sampleRate: number, chunks: readonly number[], params = initial) {
  const replies: DeviceToShell[] = [];
  const core = createDeviceCore(definition, (reply) => replies.push(reply));
  core.handle({ type: 'configure', sampleRate, blockFrames: 512, encoding: 'f32' });
  core.handle({ type: 'state.set', state: { params } });
  const output = new Float32Array(input.length);
  let t0 = 0;
  let chunk = 0;
  while (t0 < frames) {
    const count = Math.min(chunks[chunk++ % chunks.length]!, frames - t0);
    const end = t0 + count;
    core.handle({
      type: 'render', t0, frames: count, input: input.subarray(t0 * 2, end * 2),
      events: events.filter(event => event.t >= t0 && event.t < end),
    });
    const reply = replies.at(-1);
    if (reply?.type !== 'block' || !(reply.pcm instanceof Float32Array)) throw Error('Expected f32 PCM');
    output.set(reply.pcm, t0 * 2);
    t0 = end;
  }
  return output;
}

it.each([44100, 48000, 96000])('keeps exact tape PCM across extra render boundaries at %d Hz', (sampleRate) => {
  const contiguous = render(sampleRate, [frames]);
  const segmented = render(sampleRate, [1, 17, 199, 512, 3, 683, 64]);
  expect(contiguous.some(sample => Math.abs(sample) > 0.1)).toBe(true);
  // Check all float bits, including signed zeros and the tails after a panic.
  expect(new Uint32Array(segmented.buffer)).toEqual(new Uint32Array(contiguous.buffer));
});

it.each([44100, 48000, 96000])('keeps the LFOs in phase after starting with no modulation at %d Hz', sampleRate => {
  const muted = render(sampleRate, [512], { ...initial, wow: 0, flutter: 0 });
  // This nonzero modulation takes the full oscillator path but is too small
  // to change a one-sample delay in double precision. Both depths ramp up later.
  const reference = render(sampleRate, [512], { ...initial, wow: 1e-22, flutter: 1e-22 });
  expect(new Uint32Array(muted.buffer)).toEqual(new Uint32Array(reference.buffer));
});
