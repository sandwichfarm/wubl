import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ready, starter } from '../../../apps/desktop/test/session.mjs';
import { PARITY } from '../../../apps/studio/src/agent/parity.ts';

const toolNames = [...new Set(PARITY.flatMap(r => r.tool ? [r.tool.split('.')[0]] : []))].sort();
const rust = ['authorizeEdit', 'edithistory_commit', 'edithistory_navigate', 'edithistory_rollback',
  'track_sources', 'scene_destinations', 'planner_next'];

// This observer runs in the top frame of a disposable, untimed session.
// Count calls to the packaged exports without replacing any results.
function observe({ web, exports }) {
  if (self !== top) return;
  if (web) {
    const tools = window.replayTools = new Map();
    const registerTool = (tool, { signal }) => {
      tools.set(tool.name, tool);
      signal.addEventListener('abort', () => tools.delete(tool.name));
    };
    Object.defineProperty(document, 'modelContext', { value: { registerTool } });
  }
  const hits = window.replayHits = {};
  const prototype = WebAssembly.Instance.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'exports');
  const seen = new WeakMap();
  Object.defineProperty(prototype, 'exports', {
    ...descriptor,
    get() {
      if (seen.has(this)) return seen.get(this);
      const original = descriptor.get.call(this);
      const names = exports.filter(name => typeof original[name] === 'function');
      if (!names.length) return original;
      const wrapped = { ...original };
      for (const name of names) {
        wrapped[name] = (...args) => {
          const result = original[name](...args);
          hits[name] = (hits[name] ?? 0) + 1;
          return result;
        };
      }
      seen.set(this, wrapped);
      return wrapped;
    },
  });
}

async function webPort(page) {
  assert.equal(await page.evaluate(() => window.replayTools.size), 0);
  await page.locator('[data-webmcp-on]').click();
  await page.waitForFunction(() => window.replayTools.size > 0);
  const tools = await page.evaluate(() => [...window.replayTools.values()].map(({ name, description, inputSchema, annotations }) =>
    ({ name, description, inputSchema, annotations })));
  assert.deepEqual(tools.map(t => t.name).sort(), toolNames.map(name => 'wubl_' + name));
  return {
    tools,
    async call(name, input) {
      const out = await page.evaluate(([key, args]) => window.replayTools.get(key).execute(args), ['wubl_' + name, input]);
      return JSON.parse(out);
    },
    async close() {
      await page.locator('[data-setting="connect.webmcp"]').getByRole('button', { name: 'OFF' }).click();
      await page.waitForFunction(() => window.replayTools.size === 0);
    },
  };
}

async function desktopPort(page) {
  assert.equal(await page.locator('[data-token]').count(), 0);
  await page.locator('[data-mcp-on]').click();
  const panel = page.locator('[data-agent] details', { hasText: 'CONNECT AN AGENT' });
  await panel.getByRole('button', { name: 'SHOW', exact: true }).click();
  const url = (await panel.locator('.kv code:not([data-token])').innerText()).trim();
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(url), 'Expected a loopback MCP endpoint');
  const token = (await panel.locator('[data-token]').innerText()).trim();
  await panel.getByRole('button', { name: 'HIDE', exact: true }).click();
  assert.ok(/^[A-Za-z0-9_-]+$/.test(token), 'Expected an unmasked token');
  for (const [headers, expected] of [[{}, 401], [{ Origin: new URL(url).origin }, 403]]) {
    const response = await fetch(url, { method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
    assert.equal(response.status, expected);
    await response.body?.cancel();
  }
  let id = 0;
  async function rpc(method, params) {
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    assert.equal(response.status, 200);
    const message = await response.json();
    assert.equal(message.id, id);
    assert.ok(message.result, 'No result for ' + method);
    return message.result;
  }
  const info = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'parity', version: '1' } });
  assert.equal(info.serverInfo.name, 'wubl');
  const { tools } = await rpc('tools/list', {});
  assert.deepEqual(tools.map(t => t.name).sort(), toolNames);
  return {
    tools,
    async call(name, input) {
      const result = await rpc('tools/call', { name, arguments: input });
      const value = JSON.parse(result.content[0].text);
      assert.equal(result.isError, !!value.error);
      if (name === 'listen_live' && !result.isError) {
        assert.equal(result.content[1].mimeType, 'audio/wav');
        const wav = Buffer.from(result.content[1].data, 'base64');
        assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
        assert.equal(wav.readUInt32LE(24), value.sample_rate);
        assert.equal(wav.length, 44 + value.channels * 2 * value.seconds * value.sample_rate);
      }
      return value;
    },
    async close() {
      await panel.getByRole('button', { name: 'OFF', exact: true }).click();
      await panel.locator('[data-token]').waitFor({ state: 'detached' });
      await assert.rejects(rpc('tools/list', {}), error => error.cause?.code === 'ECONNREFUSED');
    },
  };
}

export async function connect(page, platform) {
  const web = platform === 'web';
  await page.addInitScript(observe, { web, exports: rust });
  await page.reload();
  if (web) {
    await page.waitForFunction(() => window.__wubl?.studio.ctx);
    // Both builds run with autoplay enabled, so require a real resume on a key press.
    const suspended = await page.evaluate(async () => {
      const { ctx } = window.__wubl.studio;
      await ctx.suspend();
      return ctx.state;
    });
    assert.equal(suspended, 'suspended');
    await page.keyboard.press('Shift');
    await page.waitForFunction(() => window.__wubl.studio.ctx.state === 'running');
  }
  await ready(page, 16);
  const silent = await page.evaluate(() => window.__wubl.studio.audio?.driver === 'simulated' || !!window.__staticProof?.muted);
  assert.ok(silent, 'Expected simulated desktop audio or muted browser output');
  await starter(page);
  await page.evaluate(() => {
    const s = window.__wubl;
    s.clearHistory();
    s.setLayout(l => ({ ...l, right: { open: true, view: 'agent' } }));
  });
  const control = page.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' });
  await control.click();
  const port = await (web ? webPort(page) : desktopPort(page));
  await control.click();
  return {
    call: port.call,
    definitions: port.tools,
    catalog: { count: port.tools.length, sha: createHash('sha256').update(JSON.stringify(port.tools)).digest('hex') },
    async finish(ported) {
      await control.click();
      await port.close();
      const hits = await page.evaluate(() => window.replayHits);
      if (ported) for (const name of rust) assert.ok(hits[name] > 0, 'Did not execute ' + name);
      else assert.deepEqual(hits, {});
      return hits;
    },
  };
}
