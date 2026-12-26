import assert from 'node:assert/strict';
import test from 'node:test';
import { BUNDLED_DEVICE_PINS } from '../../../apps/studio/src/generated/device-pins.ts';
import { catalogChanges, checkPin, commonResult, compareCatalog } from './bindings.mjs';

test('normalizing legacy tool results refuses unapproved source or transport changes', () => {
  const name = 'get_module_source one';
  const source = { code: 'unchanged', format: 'javascript', fork_only: false };
  assert.deepEqual(commonResult(name, source), { code: source.code });
  assert.throws(() => commonResult(name, { ...source, fork_only: true }), assert.AssertionError);
  assert.throws(() => commonResult(name, { ...source, format: 'flow' }), assert.AssertionError);
  const local = { module: 'sha256:' + 'd'.repeat(64), transport: 'flow', binding: 'flow' };
  assert.throws(() => commonResult('describe_module one', local), assert.AssertionError);
  assert.equal(commonResult('inspect', source), source);
  assert.equal(commonResult('get_module_source two', null), null);
});

test('project comparison preserves the saved pins while counting only the shared shape', () => {
  const track = { kind: 'acid', label: 'Säge' };
  const json = { tracks: [{ ...track, pin: { hash: BUNDLED_DEVICE_PINS.acid } }] };
  const saved = { json, bytes: Buffer.byteLength(JSON.stringify(json, null, 1)) };
  const common = commonResult('project.save', saved);
  assert.equal(common.bytes, Buffer.byteLength(JSON.stringify({ tracks: [track] }, null, 1)));
  assert.equal(common.json.tracks[0].pin.hash, BUNDLED_DEVICE_PINS.acid);
  assert.ok(common.bytes < saved.bytes);
});

const names = ['test_module', 'profile_module'];
const format = { type: 'string', enum: ['flow', 'javascript'] };

function definitions(version, prefix = '') {
  // The actual WebMCP definitions share field objects through TARGET and DRAFT.
  const module = { type: 'string', description: version + ' address' };
  const code = { type: 'string', description: version + ' source' };
  return names.map(name => ({
    name: prefix + name,
    inputSchema: { properties: { module, code, ...(version === 'new' ? { format } : {}) } },
  }));
}

test('shared WebMCP schemas and individually serialized desktop schemas report every change', () => {
  const expected = names.flatMap(name => [
    [name, 'module', 'old address', 'new address'],
    [name, 'code', 'old source', 'new source'],
    [name, 'format', format],
  ]);
  const web = definitions('new', 'wubl_');
  assert.deepEqual(catalogChanges(definitions('old', 'wubl_'), web), expected);
  assert.deepEqual(web, definitions('new', 'wubl_'));
  const desktop = version => definitions(version).map(tool => JSON.parse(JSON.stringify(tool)));
  assert.deepEqual(catalogChanges(desktop('old'), desktop('new')), expected);
});

test('schema changes outside the exact approved field set and incomplete catalogs fail', () => {
  const before = definitions('old');
  const after = definitions('new');
  const compare = () => catalogChanges(before, after);
  assert.throws(() => compareCatalog({ definitions: before }, { definitions: after }), /FLOW module tool definitions/);
  after[1].inputSchema.properties.code.type = 'number';
  assert.throws(compare, /Unexpected change/);
  assert.throws(() => catalogChanges(before, definitions('new').reverse()), /Unexpected change/);
  assert.throws(() => catalogChanges(before, after.slice(1)), assert.AssertionError);
});

test('bundled, local and signed identities must match the checkout and the original signed event', () => {
  const hash = 'a'.repeat(64);
  const event = { id: 'b'.repeat(64) };
  const instrument = { address: 'signed', hash, event };
  const local = { protocol: 'napplet', projection: 'iframe', hash };
  const signed = { ...local, eventId: event.id };
  const bundled = { protocol: 'flow', projection: 'iframe', hash: BUNDLED_DEVICE_PINS.acid };
  const verify = (kind, pin) => checkPin({ kind, pin }, instrument);
  verify('acid', bundled);
  verify('sha256:' + hash, local);
  verify('signed', signed);
  assert.throws(() => verify('acid', { ...bundled, hash: 'changed' }), assert.AssertionError);
  assert.throws(() => verify('sha256:' + event.id, local), assert.AssertionError);
  assert.throws(() => verify('signed', { ...signed, eventId: hash }), assert.AssertionError);
});
