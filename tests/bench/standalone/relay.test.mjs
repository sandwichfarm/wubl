import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFile, link, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { relayPort } from './relay/bridge.ts';
import { applyRelayOverlay } from './relay/overlay.mjs';
import { command, schedule } from './plan.mjs';
import { marker } from './stage-copy.mjs';

const meter = globalThis.__wublRelay;
const original = new URL('../../../packages/host/src/flow-mount.ts', import.meta.url);
const mount = 'packages/host/src/flow-mount.ts';
const helper = 'packages/host/src/benchmark-relay.ts';

afterEach(() => {
  meter.end();
  delete globalThis.__flowTrial;
});

test('all route controls use the same staged app and JS placement as the ordinary iframe job', () => {
  const controls = schedule('capacity').filter(job => job.arm === 'R');
  assert.equal(controls.length, 16);
  const builds = { I: { dist: '/paired/web', desktop: '/paired/app' } };
  const ambient = { WUBL_SINK_WORKER: '1', WUBL_RUNTIME_WORKER: '1', QUERY: '?sink=worker&kehto=worker' };
  for (const workers of [false, true]) {
    const options = { builds, ambient, policy: { workers }, dir: '/paired' };
    for (const job of controls) {
      const { args, env } = command(job, options);
      assert.equal(env.ARM, 'R');
      assert.equal(env.FLOW_MATRIX, '1');
      assert.equal(env.FLOW_RELAY, '1');
      for (const flag of Object.keys(ambient)) assert.ok(!(flag in env));
      const direct = command({ ...job, arm: 'I' }, options);
      assert.deepEqual(direct, { args, env: { ...env, ARM: 'I', FLOW_RELAY: '0' } });
    }
  }
});

async function staging(t, overrides = {}) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'wubl-relay-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  await mkdir(dirname(join(root, mount)), { recursive: true });
  await copyFile(original, join(root, mount));
  const receipt = { arm: 'I', phase: 'copied', revision: 'd'.repeat(40), ...overrides };
  await writeFile(join(root, marker), JSON.stringify(receipt));
  return root;
}

test('a single I overlay sits after iframe admission and before transport binding', { timeout: 15000 }, async t => {
  const root = await staging(t);
  const baseline = await readFile(original, 'utf8');
  assert.deepEqual(await applyRelayOverlay(root), [mount, helper]);
  const staged = await readFile(join(root, mount), 'utf8');
  assert.match(staged, /if \(frame\) relay = relayPort\(port, events.revoked, transport.remote\);\s+transport.bindFlow\(\{/);
  assert.match(staged, /port: relay\?\.port \?\? port/);
  assert.match(staged, /relay\?\.close\(\); renderer\?\.dispose\(\); binding\.dispose\(\);/);
  assert.deepEqual(await readFile(join(root, helper)), await readFile(new URL('./relay/bridge.ts', import.meta.url)));
  assert.equal(await readFile(original, 'utf8'), baseline);
  await assert.rejects(applyRelayOverlay(root), /Unexpected host mount/);
});

// Bundle the actual staged mount and bridge. Only the mount's dependencies
// are fixtures, so the selected host endpoint and teardown run as built.
async function stagedHost(t) {
  const root = await staging(t);
  await applyRelayOverlay(root);
  const result = await build({
    entryPoints: [join(root, mount)], bundle: true, write: false, format: 'iife', globalName: 'host',
    plugins: [{
      name: 'mounted-guest',
      setup(plugin) {
        plugin.onResolve({ filter: /.*/ }, ({ kind, path }) => {
          if (kind !== 'entry-point' && path !== './benchmark-relay.ts') return { path, namespace: 'stub' };
        });
        plugin.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'module.exports = globalThis.fixture' }));
      },
    }],
  });
  const fixture = { framePolicy: () => ({ native: true }), compiledTempo: () => false, mountIframe: null, mountWasm: null };
  const context = { ArrayBuffer, MessageChannel, fixture };
  runInNewContext(result.outputFiles[0].text, context);
  return context;
}

async function stagedMount(t, context, { frame, relay, remote }) {
  const { port1: port, port2: guest } = new MessageChannel();
  const binding = { port, dispose: () => port.close() };
  let bound, forwarded = false;
  if (frame) binding.frame = { dataset: {} };
  if (remote) {
    binding.port = undefined;
    binding.forward = () => { forwarded = true; return port; };
  }
  context.fixture.mountIframe = context.fixture.mountWasm = () => binding;
  context.__flowTrial = { relay };
  const prepared = await context.host.prepareFlow({
    generation: 4, source: frame ? '<html>' : new Uint8Array(), events: { revoked: assert.fail },
    options: { protocol: 'flow' }, transport: { remote, bindFlow: value => { bound = value; } },
  });
  t.after(() => { prepared.dispose(); guest.close(); });
  prepared.start();
  assert.equal(forwarded, remote);
  assert.equal(bound.generation, 4);
  assert.equal(bound.native, true);
  assert.equal(bound.legacy, false);
  assert.equal(bound.port === port, !frame || !relay);
  assert.equal((await through(bound.port, guest, { id: 8 })).id, 8);
  assert.equal((await through(guest, bound.port, { id: 8 })).id, 8);
  prepared.dispose();
}

test('one staged bundle preserves host placement, the WASM endpoint and normal disposal', { timeout: 15000 }, async t => {
  const context = await stagedHost(t);
  context.__wublRelay.begin();
  await stagedMount(t, context, { frame: true, relay: false, remote: false });
  await stagedMount(t, context, { frame: true, relay: true, remote: false });
  await stagedMount(t, context, { frame: true, relay: true, remote: true });
  await stagedMount(t, context, { frame: false, relay: true, remote: false });
  const { mounts, endpoints, channels, sent, returned } = context.__wublRelay.snapshot();
  assert.deepEqual([mounts, endpoints.local, endpoints.remote, channels, sent, returned], [2, 2, 1, 2, 2, 2]);
});

test('reject source drift, other arms, occupied files and stage aliases before writing', { timeout: 15000 }, async t => {
  for (const change of [{ arm: 'D' }, { phase: 'instrumented' }, { revision: 'xyz' }]) {
    const root = await staging(t, change);
    await assert.rejects(applyRelayOverlay(root), { code: 'ERR_ASSERTION' });
  }
  const checkout = await staging(t);
  await mkdir(join(checkout, '.git'));
  await assert.rejects(applyRelayOverlay(checkout), /Refusing a checkout/);
  const occupied = await staging(t);
  await writeFile(join(occupied, helper), 'sentinel');
  await assert.rejects(applyRelayOverlay(occupied), { code: 'EEXIST' });
  assert.equal(await readFile(join(occupied, helper), 'utf8'), 'sentinel');
  const shared = await staging(t);
  await link(join(shared, mount), join(shared, 'alias'));
  await assert.rejects(applyRelayOverlay(shared), /private staging file/);
  const stage = await staging(t);
  const pointer = join(shared, 'pointer');
  await symlink(stage, pointer, 'junction');
  await assert.rejects(applyRelayOverlay(pointer), /private staging file/);
  await writeFile(join(stage, mount), 'transport.bindFlow({');
  await assert.rejects(applyRelayOverlay(stage), /Unexpected host mount/);
});

function connection(t, before) {
  globalThis.__flowTrial = { relay: true };
  const { port1: bound, port2: guest } = new MessageChannel();
  before?.(bound);
  const { promise: failure, resolve } = Promise.withResolvers();
  const relay = relayPort(bound, resolve);
  t.after(() => {
    relay.close();
    guest.close();
  });
  return { host: relay.port, guest, bound, failure, close: relay.close };
}

async function through(from, to, packet, transfers = []) {
  const next = once(to, 'message');
  from.postMessage(packet, transfers);
  for (const span of transfers) assert.equal(span.byteLength, 0);
  return (await next)[0];
}

test('default, direct and non-boolean controls leave the guarded endpoint unchanged', { timeout: 15000 }, async () => {
  const { port1, port2 } = new MessageChannel();
  const before = meter.snapshot();
  try {
    assert.equal(relayPort(port1, assert.fail), undefined);
    for (const relay of [false, 1, 'true']) {
      globalThis.__flowTrial = { relay };
      assert.equal(relayPort(port1, assert.fail), undefined);
    }
    assert.equal(await through(port2, port1, 21), 21);
    assert.equal(relayPort(port1, assert.fail, true), undefined);
    before.endpoints.local += 4;
    before.endpoints.remote++;
    assert.deepEqual(meter.snapshot(), before);
  } finally {
    port1.close();
    port2.close();
  }
});

test('only two extra posts, with native transfers for every span and no edits to cloned fields', { timeout: 15000 }, async t => {
  const { host, guest, bound } = connection(t);
  const originalPost = MessagePort.prototype.postMessage;
  const posts = [];
  t.mock.method(MessagePort.prototype, 'postMessage', function(packet, transfers) {
    const result = originalPost.call(this, packet, transfers);
    if (packet?.id === 8) posts.push({ sender: this, transfers: [...transfers], list: transfers });
    return result;
  });
  meter.begin();
  const data = Float32Array.of(0, -0, -5, 1).buffer;
  const auxiliary = new ArrayBuffer(16);
  const meta = new ArrayBuffer(14);
  const work = { id: 8, data, auxiliary, meta };
  const copy = structuredClone(work);
  assert.deepEqual(await through(host, guest, work, [data, meta]), copy);
  assert.equal(auxiliary.byteLength, 16, 'borrowed original stays usable');
  const reply = {
    id: 8, data: new ArrayBuffer(24), receipt: true, signals: [new ArrayBuffer(36), new ArrayBuffer(40)],
    meta: { updates: [4, -0, null] },
  };
  const expected = structuredClone(reply);
  assert.deepEqual(await through(guest, host, reply, [reply.data, ...reply.signals]), expected);
  assert.equal(posts.length, 4);
  assert.equal(posts[1].sender, bound);
  assert.equal(posts[1].list, posts[3].list, 'reuse only the empty transfer list');
  assert.equal(posts[1].list.length, 0);
  for (const { transfers } of [posts[1], posts[3]]) {
    assert.equal(transfers.length, 3);
    for (const span of transfers) assert.equal(span.byteLength, 0);
  }
  const { sent, returned, bytes, pending, turns, transferredBytes } = meter.snapshot();
  assert.deepEqual([sent, returned, bytes, pending, turns, transferredBytes], [1, 1, 146, 0, 2, 146]);
});

test('scoped ordinals include drain replies, exclude stale/background work and support multiple ports', { timeout: 15000 }, async t => {
  const a = connection(t), b = connection(t);
  const before = meter.snapshot().cumulative;
  const send = (channel, id) => through(channel.host, channel.guest, { id });
  const reply = (channel, id) => through(channel.guest, channel.host, { id, data: new ArrayBuffer(4) });
  await send(a, 1);
  meter.begin();
  await send(a, 2);
  await send(a, 4);
  await send(b, 2);
  await reply(a, 1);
  await reply(a, 4);
  meter.end();
  await send(a, 8);
  await reply(a, 8);
  await reply(b, 2);
  assert.equal(meter.snapshot().pending, 1);
  await reply(a, 2);
  const { sent, returned, bytes, pending, channels, cumulative } = meter.snapshot();
  assert.deepEqual([sent, returned, bytes, pending, channels], [3, 3, 12, 0, 2]);
  assert.equal(cumulative.sent - before.sent, 5);
  assert.equal(cumulative.returned - before.returned, 5);
  meter.begin();
  await reply(a, 2);
  assert.equal(meter.snapshot().returned, 0, 'old generation of the observation remains separate');
  await send(a, 10);
  assert.equal(meter.snapshot().channels, 1);
  assert.equal(meter.snapshot().pending, 1);
});

test('the original capture guard can veto a message, controls stay ordered and separately counted', { timeout: 15000 }, async t => {
  const { host, guest } = connection(t, bound => {
    bound.addEventListener('message', event => {
      if (event.data === 'veto') event.stopImmediatePropagation();
    }, true);
  });
  const before = meter.snapshot().cumulative;
  const packet = Uint8Array.of(1, 2, 3, 4).buffer;
  const admitted = await through(host, guest, packet, [packet]);
  meter.begin();
  guest.postMessage('veto');
  assert.deepEqual(await through(guest, host, admitted, [admitted]), Uint8Array.of(1, 2, 3, 4).buffer);
  const { controls, controlBytes, sent, returned, bytes, cumulative } = meter.snapshot();
  assert.deepEqual([controls, controlBytes, sent, returned, bytes], [1, 4, 0, 0, 0]);
  assert.equal(cumulative.controlBytes - before.controlBytes, 8);
  assert.equal(cumulative.controls - before.controls, 2);
  assert.equal(cumulative.turns - before.turns, 2);
  assert.equal(cumulative.transferredBytes - before.transferredBytes, 8);
});

test('reject hidden capabilities and aliases through the original revocation callback', { timeout: 15000 }, async t => {
  const before = meter.snapshot().faults;
  const extra = new MessageChannel();
  const closed = once(extra.port2, 'close');
  const first = connection(t);
  first.guest.postMessage({ id: 1 }, [extra.port1]);
  assert.match(await first.failure, /relay failed/);
  await closed;
  extra.port2.close();
  const invalid = new Uint8Array(8);
  for (const packet of [{ signals: {} }, { signals: Array(65) }, { data: invalid }, { data: invalid, auxiliary: new ArrayBuffer(4) }]) {
    const bad = connection(t);
    bad.guest.postMessage(packet);
    assert.match(await bad.failure, /relay failed/);
  }
  const alias = connection(t);
  const data = new ArrayBuffer(8);
  alias.guest.postMessage({ id: 1, data, meta: data }, [data]);
  assert.match(await alias.failure, /relay failed/);
  assert.equal(meter.snapshot().faults - before, 6);
});

test('message errors and close are terminal and idempotent', { timeout: 15000 }, async t => {
  const before = meter.snapshot().faults;
  const { bound, failure } = connection(t);
  assert.throws(() => relayPort(bound, assert.fail), /already relayed/);
  bound.dispatchEvent(new MessageEvent('messageerror'));
  assert.match(await failure, /relay failed/);
  assert.throws(() => relayPort(bound, assert.fail), /already relayed/);
  bound.dispatchEvent(new MessageEvent('messageerror'));
  bound.dispatchEvent(new MessageEvent('message', { data: { id: 1 } }));
  assert.equal(meter.snapshot().faults - before, 1);
  const peer = connection(t);
  const end = once(peer.guest, 'close');
  peer.host.close();
  await end;
  assert.equal(meter.snapshot().faults - before, 1);
});

test('one port preserves a long run of noncontiguous ordinals across a drain boundary', { timeout: 15000 }, async t => {
  const { host, guest } = connection(t);
  const before = meter.snapshot().faults;
  meter.begin();
  for (let id = 1; id <= 512; id += 2) {
    assert.equal((await through(host, guest, { id })).id, id);
    if (id === 511) meter.end();
    assert.equal((await through(guest, host, { id })).id, id);
  }
  const { sent, returned, pending, faults } = meter.snapshot();
  assert.deepEqual([sent, returned, pending, faults], [256, 256, 0, before]);
});
