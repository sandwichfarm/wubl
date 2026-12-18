const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { mkdtempSync, rmSync, readFileSync, statSync } = require('node:fs');
const { request } = require('node:http');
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
