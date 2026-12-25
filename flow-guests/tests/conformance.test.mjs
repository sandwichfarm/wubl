import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Guest, load, configure } from './guest.mjs';
import { acid, saturate, createDeviceCore, decodeDeviceSignal, harnessOver, runChecks } from './reference.mjs';

for (const definition of [acid, saturate]) {
  const module = load(definition.name);

  test(`${definition.name} opens from one descriptor with the TypeScript controls and stereo f32`, () => {
    assert.deepEqual(WebAssembly.Module.imports(module), []);
    const sections = WebAssembly.Module.customSections(module, 'flow.descriptor');
    assert.equal(sections.length, 1);
    const descriptor = JSON.parse(new TextDecoder().decode(sections[0]));
    assert.deepEqual(descriptor, {
      abi: 65536, profile: 'wubl.audio/1', name: definition.name, role: definition.role,
    });
    const guest = new Guest(module);
    const reference = createDeviceCore(definition, () => assert.fail('Unexpected signal'));
    assert.deepEqual(decodeDeviceSignal(guest.hello), {
      ...reference.hello, profile: 'wubl.audio/1', encodings: ['f32'], transport: 'flow',
    });
    assert.throws(() => guest.exports.memory.grow(1), RangeError);
    assert.deepEqual(guest.signal(configure()), { type: 'ready' });
    guest.close();
  });

  test(`${definition.name} passes Wubl device conformance in the compiled guest`, (t) => {
    const instances = [];
    const result = runChecks(definition, () => {
      const guest = new Guest(module);
      instances.push(guest);
      const replies = [guest.hello];
      return harnessOver(replies, (message) => {
        if (message.type === 'render') {
          const { t0, frames } = message;
          replies.push({ type: 'block', t0, frames, pcm: guest.render(message) });
        } else {
          const reply = guest.signal(message);
          if (reply) replies.push(reply);
        }
      });
    });
    for (const guest of instances) guest.close();
    assert.deepEqual(result.checks.filter((c) => !c.ok), []);
    t.diagnostic(`${result.checks.length} checks, ${result.msPerBlock.toFixed(3)} ms/block`);
  });
}
