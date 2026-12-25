import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { distribution } from '../../e2e/fixtures/static-distribution.mjs';
import { downloadProfile, shapeDownloads } from './download-profile.mjs';

test('a link profile uses decimal megabits and a lower bound on request latency', () => {
  assert.deepEqual(downloadProfile({}), { urlPattern: '', latency: 40, downloadThroughput: 2500000, uploadThroughput: -1 });
  assert.equal(downloadProfile({ COLD_DOWN_MBPS: '1.5', COLD_LATENCY_MS: '0' }).downloadThroughput, 187500);
  for (const bad of ['0', 'NaN', '-1', 'Infinity']) assert.throws(() => downloadProfile({ COLD_DOWN_MBPS: bad }));
  assert.throws(() => downloadProfile({ COLD_LATENCY_MS: '-1' }));
});

test('the link probe requires a gzip response with the matching rule on the same request', async () => {
  const profile = downloadProfile({});
  const cdp = new EventEmitter();
  cdp.send = async (name, data) => {
    if (name === 'Network.enable') return {};
    assert.equal(name, 'Network.emulateNetworkConditionsByRule');
    assert.deepEqual(data.matchedNetworkConditions, [profile]);
    return { ruleIds: ['active'] };
  };
  const page = { context: () => ({ newCDPSession: async () => cdp }) };
  const summary = await shapeDownloads(page, profile);
  const rule = (requestId, id) => cdp.emit('Network.requestWillBeSentExtraInfo', { requestId, appliedNetworkConditionsId: id });
  const reply = (requestId, headers) => cdp.emit('Network.responseReceived', { requestId, response: { headers } });
  rule('one', 'inactive');
  reply('one', { 'content-encoding': 'gzip' });
  rule('two', 'active');
  reply('two', {});
  assert.throws(summary, /No gzip response/);
  reply('three', { 'Content-Encoding': 'gzip' });
  rule('three', 'active');
  assert.deepEqual(summary(), { ...profile, matchedRequests: 2, gzipResponses: 1 });
});

test('a compressed static site still supports plain bytes and validates the served Wasm', async t => {
  const root = mkdtempSync(join(tmpdir(), 'wubl-static-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const html = '<title>Trial</title>'.repeat(100);
  writeFileSync(join(root, 'index.html'), html);
  writeFileSync(join(root, 'engine.wasm'), Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
  const host = await distribution(root, '/app/', { gzip: true });
  t.after(() => host.close());
  for (const encoding of ['gzip, deflate', 'identity', 'gzip;q=0']) {
    const response = await fetch(host.url, { headers: { 'Accept-Encoding': encoding } });
    assert.equal(response.headers.get('content-encoding'), encoding === 'gzip, deflate' ? 'gzip' : null);
    assert.equal(await response.text(), html);
  }
  const wasm = await fetch(host.url + 'engine.wasm');
  assert.equal(wasm.headers.get('content-encoding'), 'gzip');
  assert.equal(WebAssembly.validate(await wasm.arrayBuffer()), true);
  assert.deepEqual(await host.verifyWasm(), ['/app/engine.wasm']);
  assert.deepEqual(host.denied, []);
});
