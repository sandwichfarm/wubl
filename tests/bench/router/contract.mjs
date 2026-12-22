// Run after build.mjs. Use the same port snapshots, grants and handoff
// failures against the released JS factory and the actual compiled Wasm.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

const input = file => pathToFileURL(resolve(process.argv[2], 'generated', file));
const { createIncRuntime } = await import(input('reference.mjs'));
const { createRouter } = await import(input('adapter.mjs'));
const { prepareIncMessage: prepare } = await import(input('inc.mjs'));
const { default: init, WebRouter: Router } = await import(input('router.js'));
await init({ module_or_path: readFileSync(input('router_bg.wasm')) });

function fixture(patched, beforeDelivery) {
  const sources = new Map(), queue = [], blocked = new Set(), failed = new Set();
  const registry = {
    getEntryByWindowId: id => sources.get(id),
    getAllEntries: () => [...sources.values()],
  };
  const hooks = {
    crypto,
    sendToNapplet(id, message) {
      beforeDelivery?.(id, message);
      if (failed.has(id) && message.type !== 'inc.channel.closed') return false;
      queue.push([id, structuredClone(message)]);
      return true;
    },
  };
  const authorize = id => !blocked.has(id);
  const api = patched
    ? createRouter({ Router, hooks, registry, prepare, authorize })
    : createIncRuntime(hooks, registry, authorize);
  function register(id) {
    sources.set(id, Object.freeze({ dTag: 'duplicate', aggregateHash: 'a'.repeat(64), registeredAt: 1 }));
    api.retireEndpoint(id);
    return api.endpointId(id);
  }
  function send(id, message) {
    api.handleMessage(id, structuredClone(message));
    return queue.splice(0);
  }
  function open(source, peer) {
    const target = api.endpointId(peer);
    const rows = send(source, { type: 'inc.channel.open', id: 'connect', target });
    const channelId = rows[0][1].channelId;
    assert.match(channelId, /^[0-9a-f]{32}$/);
    assert.deepEqual(rows, [
      [peer, { type: 'inc.channel.opened', channelId, peer: api.endpointId(source) }],
      [source, { type: 'inc.channel.open.result', channelId, peer: target, id: 'connect' }],
    ]);
    return channelId;
  }
  const ids = ['sink', 'one', 'two'].map(register);
  assert.equal(new Set(ids).size, ids.length);
  return { api, sources, blocked, failed, register, send, open, drain: () => queue.splice(0) };
}

function checkValues(port) {
  const channelId = port.open('sink', 'one');
  const storage = new Uint32Array([1, 0x80000000, 0x7fc05432, 0x7f800000, 0xbf000000, 3]);
  const view = new Float32Array(storage.buffer, 4, 4);
  const payload = { sidechain: [view], input: view.subarray(2), empty: new Float32Array() };
  const expected = storage.slice();
  const emit = { type: 'inc.channel.emit', sender: 'forged', channelId, payload };
  assert.deepEqual(port.send('two', emit), []);
  const [[peer, received]] = port.send('sink', emit);
  storage.fill(0);
  assert.equal(peer, 'one');
  assert.equal(received.sender, port.api.endpointId('sink'));
  assert.equal(received.payload.empty.length, 0);
  const copy = received.payload.sidechain[0];
  assert.ok(copy instanceof Float32Array);
  assert.equal(copy.byteOffset, 4);
  assert.equal(copy.buffer, received.payload.input.buffer);
  assert.deepEqual(new Uint32Array(copy.buffer), expected);
  const pcm = new Float32Array(2 * 150000).fill(.25);
  for (const value of [null, { type: 'sample.load', pcm }, { encoding: 'i16b64', input: 'AAE=' }]) {
    const [[, event]] = port.send('sink', { ...emit, payload: value });
    assert.deepEqual(event.payload, value);
  }
  const [[, empty]] = port.send('one', { type: emit.type, channelId });
  assert.equal(Object.hasOwn(empty, 'payload'), false);
}

function checkRevocation(port) {
  const { api, blocked, register, open, send, drain } = port;
  const previous = api.endpointId('one');
  assert.equal(api.endpointId('inactive'), undefined);
  const request = { type: 'inc.channel.open', id: 'o', target: previous };
  blocked.add('one');
  assert.equal(send('sink', request)[0][1].error, 'target denied');
  blocked.clear();
  const old = open('sink', 'one');
  assert.notEqual(register('one'), previous);
  assert.deepEqual(drain(), [['sink', { type: 'inc.channel.closed', channelId: old, reason: 'peer destroyed' }]]);
  assert.equal(send('sink', request)[0][1].error, 'target not found');
  assert.deepEqual(send('one', { type: 'inc.channel.emit', channelId: old, payload: 'late' }), []);
  const channelId = open('sink', 'one');
  api.revokeWindow('one');
  assert.deepEqual(drain(), ['sink', 'one'].map(id => [id, { type: 'inc.channel.closed', channelId }]));
  const stable = api.endpointId('one');
  open('sink', 'one');
  api.destroyWindow('one');
  assert.equal(drain()[0][1].reason, 'peer destroyed');
  assert.equal(api.endpointId('one'), stable);
  port.sources.delete('one');
  api.retireEndpoint('one');
  assert.equal(api.endpointId('one'), undefined);
}

function checkBroadcast(port) {
  const { api, failed, open, send } = port;
  const first = open('sink', 'one'), last = open('sink', 'two');
  failed.add('one');
  const payload = new Float32Array([.5, -.5]);
  const rows = send('sink', { type: 'inc.channel.broadcast', payload });
  assert.deepEqual(rows, [
    ...['sink', 'one'].map(id => [id, { type: 'inc.channel.closed', channelId: first, reason: 'delivery failed' }]),
    ['two', { type: 'inc.channel.event', channelId: last, sender: api.endpointId('sink'), payload }],
  ]);
  assert.equal(send('two', { type: 'inc.channel.close', channelId: last }).length, 2);
  assert.equal(send('sink', { type: 'inc.channel.open', id: 'fail', target: api.endpointId('one') })[0][1].error,
    'target unavailable');
}

function checkLimits(port) {
  const { api, open, send } = port;
  const ids = Array.from({ length: 32 }, () => open('sink', 'one'));
  const listed = send('sink', { type: 'inc.channel.list', id: 'list' })[0][1].channels;
  assert.deepEqual(listed.map(channel => channel.id), ids);
  const request = { type: 'inc.channel.open', id: 'over', target: api.endpointId('two') };
  assert.equal(send('sink', request)[0][1].error, 'channel limit reached');
}

function checkTopics(port) {
  const topic = 'meter', payload = { stereo: new Float32Array([1, 0]) };
  port.send('one', { type: 'inc.subscribe', topic, id: 'once' });
  assert.deepEqual(port.send('two', { type: 'inc.emit', topic, payload }), [
    ['one', { type: 'inc.event', topic, payload, sender: port.api.endpointId('two') }],
  ]);
  port.send('one', { type: 'inc.unsubscribe', topic });
  assert.deepEqual(port.send('two', { type: 'inc.emit', topic, payload }), []);
}

for (const patched of [false, true]) {
  for (const run of [checkValues, checkRevocation, checkBroadcast, checkLimits, checkTopics]) {
    test((patched ? 'wasm ' : 'web ') + run.name, () => {
      const port = fixture(patched);
      try { run(port); } finally { port.api.clear(); }
    });
  }
}

// The pinned Web reference predates kehto/web#575. Verify the normative
// distinction between a directed self-emit and broadcast on the Rust path.
test('a self-channel receives direct messages but is excluded from broadcast and survivor notices', () => {
  const port = fixture(true);
  try {
    const self = port.open('one', 'one');
    const peer = port.open('one', 'two');
    const direct = port.send('one', { type: 'inc.channel.emit', channelId: self, payload: 1 });
    assert.deepEqual(direct.map(([id, event]) => [id, event.channelId, event.payload]), [['one', self, 1]]);
    const broadcast = port.send('one', { type: 'inc.channel.broadcast', payload: 2 });
    assert.deepEqual(broadcast.map(([id, event]) => [id, event.channelId, event.payload]), [['two', peer, 2]]);
    port.api.destroyWindow('one');
    assert.deepEqual(port.drain(), [['two', { type: 'inc.channel.closed', channelId: peer, reason: 'peer destroyed' }]]);
  } finally { port.api.clear(); }
});

test('invalid channel values cause terminal notices, malformed topics fail before emission', () => {
  const port = fixture(true);
  try {
    const channelId = port.open('one', 'two');
    const payload = new DataView(new ArrayBuffer(16));
    assert.throws(() => port.send('one', { type: 'inc.channel.emit', channelId: payload }), TypeError);
    const rows = port.send('one', { type: 'inc.channel.emit', channelId, payload });
    assert.deepEqual(rows.map(([, notice]) => notice.reason), ['delivery failed', 'delivery failed']);
    port.open('one', 'two');
    assert.equal(port.send('one', { type: 'inc.channel.broadcast', payload }).length, 2);
    assert.throws(() => port.send('one', { type: 'inc.emit', topic: 'meter', payload }), TypeError);
  } finally { port.api.clear(); }
});

test('a replaced registration can neither send nor receive in a retirement race', () => {
  const port = fixture(true);
  const target = port.api.endpointId('two');
  const channelId = port.open('one', 'two');
  port.sources.set('two', { dTag: 'duplicate' });
  assert.deepEqual(port.send('two', { type: 'inc.channel.close', channelId }), []);
  const result = port.send('one', { type: 'inc.channel.open', id: 'stale', target });
  assert.equal(result[0][1].error, 'target denied');
  const rows = port.send('one', { type: 'inc.channel.emit', channelId, payload: 0 });
  assert.deepEqual(rows, [['one', { type: 'inc.channel.closed', channelId, reason: 'delivery failed' }]]);
  port.api.clear();
  port.api.clear();
  port.api.retireEndpoint('one');
});

test('a throwing port cannot reuse a borrowed payload or poison the next delivery', () => {
  let blocked;
  const port = fixture(true, (window, message) => {
    if (window !== 'one' || message.type !== 'inc.channel.event') return;
    try { port.send('one', { type: 'inc.emit', topic: 'reenter' }); }
    catch (error) { blocked = error.message; }
    throw Error('Destination closed');
  });
  try {
    const channelId = port.open('sink', 'one');
    const rows = port.send('sink', { type: 'inc.channel.emit', channelId, payload: 'first' });
    assert.match(blocked, /Overlapping INC dispatch/);
    assert.equal(rows[0][1].reason, 'delivery failed');
    const next = port.open('sink', 'two');
    assert.equal(port.send('sink', { type: 'inc.channel.emit', channelId: next })[0][1].payload, undefined);
  } finally { port.api.clear(); }
});

test('an exhausted native registration table does not grant an endpoint', () => {
  class Full {
    register() { return undefined; }
    free() { this.closed = true; }
  }
  const registry = { getEntryByWindowId: () => ({}) };
  const port = createRouter({ Router: Full, registry });
  assert.throws(() => port.retireEndpoint('source'), /registration failed/);
  assert.equal(port.endpointId('source'), undefined);
  port.clear();
});
