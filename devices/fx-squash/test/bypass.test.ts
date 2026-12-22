import { expect, it } from 'vitest';
import { B, harness } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

it('keeps crossover and detector history current while bypassed', () => {
  const bypass = harness(definition), wet = harness(definition);
  bypass.send({ type: 'state.set', state: { params: { depth: 0 } } });
  const input = Float32Array.from({ length: B * 2 }, (_, i) => Math.sin((i >> 1) * Math.PI / 64) * (i % 2 ? 0.8 : 0.2));
  for (let i = 0; i < 10; i++) {
    wet.render([], input);
    expect(bypass.render([], input)).toEqual(input);
  }
  // Restore the default wet depth. After its 20 ms ramp both instances must produce the same samples.
  const depth = definition.params.find((p) => p.id === 'depth')!.default;
  const start = bypass.render([{ t: bypass.t, kind: 'param', id: 'depth', value: depth }], input);
  expect(start).not.toEqual(wet.render([], input));
  bypass.render([], input);
  wet.render([], input);
  const reference = wet.render([], input);
  expect(reference).not.toEqual(input);
  expect(bypass.render([], input)).toEqual(reference);
});
