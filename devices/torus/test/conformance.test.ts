import { expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

it('streams sample-accurate, bounded and repeatable clip notes', () => {
  const result = checkDevice(definition);
  console.log(`torus ${result.msPerBlock.toFixed(3)} ms/block`);
  expect(result.checks.filter((c) => !c.ok)).toEqual([]);
});
