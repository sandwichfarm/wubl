import { expect, it } from 'vitest';
import { B, harness } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

function room(predelay: number) {
  const h = harness(definition);
  h.send({ type: 'state.set', state: { params: { mix: 100, decay: 0.2, predelay } } });
  return h;
}

const differs = (a: Float32Array, b: Float32Array) => a.some((x, i) => !Number.isFinite(x - b[i]!) || Math.abs(x - b[i]!) > 1e-5);

it.each(['finish', 'interrupt'])('switches to the rebuilt room when asked to %s the crossfade', (mode) => {
  const old = room(0), target = room(60), live = room(0);
  const input = Float32Array.from({ length: 2 * B }, (_, i) => 0.25 * Math.sin(Math.PI * (i >> 1) / 32));
  for (const h of [old, target, live]) h.render([], input);
  let mixed = false;
  // Detect the transition by comparing with both fixed rooms. The builder may change its work per block.
  for (let b = 0; b < 96; b++) {
    const a = old.render([], input);
    const z = target.render([], input);
    const x = live.render(b ? [] : [{ t: live.t, kind: 'param', id: 'predelay', value: 60 }], input);
    if (differs(x, a) && differs(x, z)) {
      mixed = true;
      if (mode === 'interrupt') break;
    }
  }
  expect(mixed).toBe(true);
  if (mode === 'finish') expect(differs(live.render([], input), target.render([], input))).toBe(false);
  for (const h of [live, target]) {
    const tail = h.render([{ t: h.t, kind: 'panic' }]);
    expect(tail.every((v) => v === 0)).toBe(true);
  }
  const impulse = new Float32Array(2 * B);
  impulse[0] = impulse[1] = 1;
  let first = -1;
  for (let b = 0; b < 16; b++) {
    const x = live.render([], b === 0 ? impulse : undefined);
    const y = target.render([], b === 0 ? impulse : undefined);
    expect(differs(x, y)).toBe(false);
    const index = x.findIndex((v) => Math.abs(v) > 1e-6);
    if (first < 0 && index >= 0) first = b * B + (index >> 1);
  }
  // The generated room builds from zero at the first pre-delayed sample.
  expect(first).toBe(2880 + 1); // 60 ms at 48 kHz, then the first nonzero sample.
  expect(live.send({ type: 'state.get', id: 'room' })).toMatchObject([
    { type: 'state', id: 'room', state: { params: { predelay: 60 }, device: null } },
  ]);
});
