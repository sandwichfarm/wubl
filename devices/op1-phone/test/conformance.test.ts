import { describe, expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

describe(definition.name, () => {
  it('passes wubl device conformance', () => {
    const r = checkDevice(definition);
    console.log(`${definition.name}: ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });
});
