import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Guest, load, configure, checkDescriptor } from '../device/tests/guest.mjs';
import { acid, saturate, checkConformance, checkIntroduction } from '../device/tests/reference.mjs';

for (const definition of [acid, saturate]) {
  const module = load(definition.name);

  test(`${definition.name} opens from one descriptor with the TypeScript controls and stereo f32`, () => {
    checkDescriptor(module, definition);
    const guest = new Guest(module);
    checkIntroduction(guest, definition);
    assert.deepEqual(guest.signal(configure()), { type: 'ready' });
    guest.close();
  });

  test(`${definition.name} passes Wubl device conformance in the compiled guest`, (t) => {
    const result = checkConformance(module, definition);
    assert.deepEqual(result.checks.filter((c) => !c.ok), []);
    t.diagnostic(`${result.checks.length} checks, ${result.msPerBlock.toFixed(3)} ms/block`);
  });
}
