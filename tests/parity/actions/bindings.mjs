import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { BUNDLED_DEVICE_PINS } from '../../../apps/studio/src/generated/device-pins.ts';

// Remove only a proven projection choice from the common snapshot. Unknown or substituted
// artifacts must fail even if the remaining song and all of its PCM happen to match.
export function checkPin(ref, instrument) {
  const { kind, pin } = ref;
  if (Object.hasOwn(BUNDLED_DEVICE_PINS, kind)) {
    assert.deepEqual(pin, { protocol: 'flow', projection: 'iframe', hash: BUNDLED_DEVICE_PINS[kind] });
  } else if (kind === instrument.address) {
    assert.deepEqual(pin, { protocol: 'napplet', projection: 'iframe', hash: instrument.hash, eventId: instrument.event.id });
  } else {
    assert.match(kind, /^sha256:[a-f0-9]{64}$/);
    assert.deepEqual(pin, { protocol: 'napplet', projection: 'iframe', hash: kind.slice(7) });
  }
}

export function commonResult(label, result) {
  if (!result || typeof result !== 'object') return result;
  if (label.startsWith('get_module_source ')) {
    const { format, fork_only, ...base } = result;
    assert.equal(format, 'javascript');
    assert.equal(fork_only, false);
    return base;
  }
  if (label.startsWith('describe_module ') && result.module?.startsWith('sha256:')) {
    const { transport, binding, hash, upgrade, ...base } = result;
    assert.equal(transport, 'flow');
    assert.equal(binding, 'napplet');
    assert.equal('sha256:' + hash, base.module);
    assert.equal(upgrade, 'Historical direct binding active. Check get_module_source for editable code. ' +
      'Get explicit consent to make a separate FLOW fork. Compare it before offering a switch.');
    return base;
  }
  if (label.startsWith('project.save') && result.json?.tracks) {
    // projects.checkedFile has already asserted the exact serialized byte count with the pins.
    const bytes = Buffer.byteLength(JSON.stringify(result.json, (key, value) => key === 'pin' ? undefined : value, 1));
    return { ...result, bytes };
  }
  return result;
}

const allowed = {
  create_module: ['description', 'format'],
  load_module: ['description'],
  get_module_source: ['description', 'module'],
  patch_module: ['description', 'module', 'format', 'adopt_fork'],
  test_module: ['module', 'code', 'format'],
  profile_module: ['module', 'code', 'format'],
  analyse_module: ['module', 'code', 'format'],
  compare_modules: ['module', 'code', 'format'],
};

// Require all differences to be confined to eight named tools and pin the changed fields
// separately. Ordering, annotations and every existing invocation shape still compare exactly.
export function catalogChanges(before, after) {
  const delta = [];
  // WebMCP reuses TARGET.module and DRAFT.code. Electron serializes each tool independently.
  // A single structuredClone of the array preserves shared objects and lets restoring an earlier
  // tool's description overwrite the value that a later tool needs to compare.
  const common = after.map(tool => structuredClone(tool));
  assert.equal(common.length, before.length);
  for (const [i, tool] of common.entries()) {
    const name = tool.name.replace(/^wubl_/, '');
    if (!Object.hasOwn(allowed, name)) continue;
    const previous = before[i];
    for (const field of allowed[name]) {
      const current = tool.inputSchema.properties;
      const prior = previous.inputSchema.properties;
      if (field === 'description') {
        delta.push([name, field, previous.description, tool.description]);
        tool.description = previous.description;
      } else if (field === 'format' || field === 'adopt_fork') {
        assert(!Object.hasOwn(prior, field));
        delta.push([name, field, current[field]]);
        delete current[field];
      } else {
        delta.push([name, field, prior[field].description, current[field].description]);
        current[field].description = prior[field].description;
      }
    }
  }
  assert.deepEqual(common, before, 'Unexpected change to the original tool definitions');
  return delta;
}

export function compareCatalog(before, after) {
  const delta = catalogChanges(before.definitions, after.definitions);
  const digest = createHash('sha256').update(JSON.stringify(delta)).digest('hex');
  assert.equal(digest, '2e2d38267fcddee35dc04ac5648cf111d367b98f5a0a924bde2738e3a5229c52', 'FLOW module tool definitions changed');
  return { tools: Object.keys(allowed), digest };
}
