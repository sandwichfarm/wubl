import { describe, expect, it } from 'vitest';
import { checkDevice } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

describe(definition.name, () => {
  it('passes wubl device conformance', () => {
    const r = checkDevice(definition);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });
});
