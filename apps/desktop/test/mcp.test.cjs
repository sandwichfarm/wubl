const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { mkdtempSync, rmSync, readFileSync, statSync, mkdirSync, writeFileSync } = require('node:fs');
const { request, createServer, Server } = require('node:http');
const { once } = require('node:events');
const { mcpEndpoint } = require('../mcp.cjs');

const TOOLS = [
  { name: 'get_session', description: 'Read the session', inputSchema: { type: 'object', properties: {} }, readOnly: true },
  { name: 'transport', description: 'Run the transport', inputSchema: { type: 'object', properties: { action: { type: 'string' } } } },
];

function raw(url, { method = 'POST', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers }, res => {
      let text = ''; res.on('data', c => (text += c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('local MCP endpoint: auth, host, origin, JSON-RPC and relayed tool calls', async t => {
  const profile = mkdtempSync(join(tmpdir(), 'wubl mcp '));
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const calls = [];
  const ep = mcpEndpoint({ profile, call: async (name, input) => { calls.push([name, input]); return name === 'transport' ? { ok: false, error: 'action must be play' } : { ok: true, result: { bpm: 120 } }; } });
  const { url, token } = await ep.start(TOOLS);
  t.after(() => ep.stop());
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  assert.ok(token.length >= 40);
  assert.equal(readFileSync(join(profile, 'mcp-token'), 'utf8'), token);
  if (process.platform !== 'win32') assert.equal(statSync(join(profile, 'mcp-token')).mode & 0o077, 0);
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  const rpc = (msg, headers = auth) => raw(url, { headers, body: JSON.stringify(msg) });

  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'Content-Type': 'application/json' })).status, 401);
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { ...auth, Authorization: 'Bearer nope' })).status, 401);
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { ...auth, Origin: 'https://evil.example' })).status, 403);
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { ...auth, Host: 'evil.example' })).status, 404);
  assert.equal((await raw(url, { method: 'GET', headers: auth })).status, 405);
  assert.equal((await raw(url.replace('/mcp', '/other'), { headers: auth, body: '{}' })).status, 404);
  assert.equal((await raw(url, { headers: auth, body: '{nope' })).status, 400);

  const init = JSON.parse((await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })).text);
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.deepEqual(init.result.capabilities, { tools: { listChanged: false } });
  assert.equal((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const list = JSON.parse((await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).text);
  assert.deepEqual(list.result.tools.map(x => [x.name, x.annotations.readOnlyHint]), [['get_session', true], ['transport', false]]);
  const ok = JSON.parse((await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_session', arguments: {} } })).text);
  assert.deepEqual(ok.result, { content: [{ type: 'text', text: '{"bpm":120}' }], isError: false });
  const bad = JSON.parse((await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'transport', arguments: { action: 'x' } } })).text);
  assert.equal(bad.result.isError, true);
  assert.match(bad.result.content[0].text, /action must be play/);
  const unknown = JSON.parse((await rpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'rm_rf', arguments: {} } })).text);
  assert.equal(unknown.error.code, -32602);
  assert.equal(JSON.parse((await rpc({ jsonrpc: '2.0', id: 6, method: 'resources/list' })).text).error.code, -32601);
  assert.deepEqual(calls, [['get_session', {}], ['transport', { action: 'x' }]]);

  // Same port and token after a restart, so an agent's configuration keeps working.
  ep.stop();
  const again = await ep.start(TOOLS);
  assert.deepEqual(again, { url, token });
});

test('local MCP endpoint refuses malformed tool lists', async t => {
  const profile = mkdtempSync(join(tmpdir(), 'wubl mcp '));
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const ep = mcpEndpoint({ profile, call: async () => ({ ok: true }) });
  await assert.rejects(ep.start([{ name: 'Bad Name', description: '', inputSchema: {} }]));
  await assert.rejects(ep.start('nope'));
  await assert.rejects(ep.start(Array(129).fill(TOOLS[0])), /Invalid tool list/);
  assert.equal(ep.running, false);
});

test('local MCP registers the expanded studio tool catalog', async t => {
  const profile = mkdtempSync(join(tmpdir(), 'wubl mcp '));
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const ep = mcpEndpoint({ profile, call: async () => ({ ok: true }) });
  t.after(() => ep.stop());
  const tools = Array.from({ length: 66 }, (_, i) => ({
    ...TOOLS[0], name: 'tool_' + String.fromCharCode(97 + (i % 26), 97 + Math.floor(i / 26)),
  }));
  const { url, token } = await ep.start(tools);
  const list = await raw(url, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(list.status, 200);
  assert.deepEqual(JSON.parse(list.text).result.tools.map(t => t.name), tools.map(t => t.name));
});

function localEndpoint(t, call) {
  const profile = mkdtempSync(join(tmpdir(), 'wubl-rpc-'));
  const endpoint = mcpEndpoint({ profile, call });
  t.after(() => {
    endpoint.stop();
    rmSync(profile, { recursive: true, force: true });
  });
  return { profile, endpoint };
}

function requester({ url, token }) {
  const headers = { Authorization: 'Bearer ' + token };
  return async msg => {
    const { status, text } = await raw(url, { headers, body: JSON.stringify(msg) });
    return { status, body: text ? JSON.parse(text) : null };
  };
}

test('an occupied saved port gets a replacement and malformed JSON-RPC is separate from notifications', async t => {
  const busy = createServer();
  busy.listen(0, '127.0.0.1');
  await once(busy, 'listening');
  t.after(() => busy.close());
  const { profile, endpoint } = localEndpoint(t, () => assert.fail('Unexpected tool call'));
  const file = join(profile, 'mcp-port');
  writeFileSync(file, String(busy.address().port));
  const address = await endpoint.start(TOOLS);
  const saved = Number(readFileSync(file));
  assert.notEqual(saved, busy.address().port);
  assert.equal(new URL(address.url).port, String(saved));
  const post = requester(address);
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
  assert.deepEqual(await post(ping), { status: 200, body: { jsonrpc: '2.0', id: 1, result: {} } });
  assert.equal((await post({ jsonrpc: '2.0', id: 1, result: {} })).status, 202);
  for (const msg of [null, {}, { ...ping, jsonrpc: '1.0' }, { ...ping, method: false }]) {
    const reply = await post(msg);
    assert.equal(reply.status, 400);
    assert.equal(reply.body.error.code, -32600);
  }
  const init = await post({ ...ping, method: 'initialize', params: { protocolVersion: 'unknown' } });
  assert.equal(init.body.result.protocolVersion, '2025-11-25');
});

test('local tool replies reject malformed inputs, report thrown failures and forward only typed media', async t => {
  const { endpoint } = localEndpoint(t, async (_name, input) => {
    if (input.fail) throw new Error(input.message);
    if (input.circular) { const result = {}; result.self = result; return { ok: true, result }; }
    return {
      ok: true, result: input,
      media: [null, { type: 'video', data: 'no' }, { type: 'image', data: false },
        { type: 'audio', mime: 'audio/wav', data: 'AQ==', private: 'ignored' },
        { type: 'image', mime: 'image/png', data: 'Ag==' }],
    };
  });
  const post = requester(await endpoint.start(TOOLS));
  const call = input => post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'transport', arguments: input } });
  assert.deepEqual((await call()).body.result.content, [
    { type: 'text', text: '{}' },
    { type: 'audio', mimeType: 'audio/wav', data: 'AQ==' },
    { type: 'image', mimeType: 'image/png', data: 'Ag==' },
  ]);
  for (const malformed of [[], 'invalid']) assert.equal((await call(malformed)).body.error.code, -32602);
  for (const message of ['tool failure', '']) {
    const { result } = (await call({ fail: true, message })).body;
    assert.equal(result.isError, true);
    assert.deepEqual(JSON.parse(result.content[0].text), { error: message || 'Studio did not answer' });
  }
  assert.equal((await call({ circular: true })).status, 500);
});

test('an unreadable profile token cannot be replaced and malformed port records are ignored', async t => {
  const { endpoint, profile } = localEndpoint(t, t.mock.fn());
  mkdirSync(join(profile, 'mcp-token'));
  await assert.rejects(endpoint.start(TOOLS), /EISDIR|EACCES|EPERM/);
  assert.equal(endpoint.running, false);
  rmSync(join(profile, 'mcp-token'), { recursive: true });
  writeFileSync(join(profile, 'mcp-port'), '70000');
  const address = await endpoint.start(TOOLS);
  assert.ok(Number(new URL(address.url).port) < 65536);
});

test('a failed ephemeral bind propagates once, without retrying an arbitrary error', async t => {
  const { endpoint } = localEndpoint(t, t.mock.fn());
  let error;
  const listen = t.mock.method(Server.prototype, 'listen', function (port, hostname) {
    assert.equal(port, 0);
    assert.equal(hostname, '127.0.0.1');
    queueMicrotask(() => this.emit('error', error));
    return this;
  });
  for (const code of ['EADDRINUSE', 'EACCES']) {
    error = Object.assign(Error('bind failure'), { code });
    await assert.rejects(endpoint.start(TOOLS), { code });
    assert.equal(endpoint.running, false);
  }
  assert.equal(listen.mock.callCount(), 2);
});

test('the endpoint enforces the cumulative body limit and never writes a second header after disconnect', async t => {
  const { Readable } = require('node:stream');
  const { setImmediate: settle } = require('node:timers/promises');
  const { endpoint } = localEndpoint(t, () => assert.fail('Unexpected tool call'));
  let server;
  const listen = Server.prototype.listen;
  t.mock.method(Server.prototype, 'listen', function (...args) {
    server = this;
    return listen.apply(this, args);
  });
  const { url, token } = await endpoint.start(TOOLS);
  const headers = { host: new URL(url).host, authorization: 'Bearer ' + token };
  const submit = async (parts, disconnect) => {
    const req = Object.assign(Readable.from(parts), { headers, url: '/mcp', method: 'POST' });
    const statuses = [];
    const res = {
      headersSent: false,
      writeHead(status) { this.headersSent = true; statuses.push(status); },
      end() { if (disconnect) throw Error('client disconnected'); },
    };
    server.emit('request', req, res);
    await settle();
    return statuses;
  };
  const part = Buffer.alloc(1024 * 1024);
  assert.deepEqual(await submit([...Array(16).fill(part), Buffer.from('x')], false), [413]);
  const ping = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }));
  assert.deepEqual(await submit([ping], true), [200]);
});
