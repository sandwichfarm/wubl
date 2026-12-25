// The same read-only account uses the native helper for direct connections and
// Chromium for a configured loopback proxy. Neither test contacts an outside host.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { generateSecretKey, finalizeEvent } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import { matchFilters } from 'nostr-tools/filter';
import { launch } from './session.mjs';

const { WebSocketServer } = createRequire(new URL('../../../packages/nostr/package.json', import.meta.url))('ws');
const name = 'Loopback Reader';
const profile = finalizeEvent({
  kind: 0, content: JSON.stringify({ name }), tags: [], created_at: Math.floor(Date.now() / 1000),
}, generateSecretKey());

async function fixture() {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const url = 'ws://127.0.0.1:' + server.address().port + '/';
  const seen = { requests: 0, direct: 0, proxied: 0, writes: 0, origins: new Set() };
  const tunnels = new Set();
  server.on('connection', (socket, request) => {
    if (tunnels.has(request.socket.remotePort)) seen.proxied++;
    else seen.direct++;
    seen.origins.add(request.headers.origin);
    socket.on('message', data => {
      const [verb, id, ...filters] = JSON.parse(data.toString());
      const send = (...frame) => socket.send(JSON.stringify(frame));
      if (verb === 'REQ') {
        seen.requests++;
        if (matchFilters(filters, profile)) send('EVENT', id, profile);
        send('EOSE', id);
      }
      if (verb === 'COUNT') send('COUNT', id, { count: 0 });
      if (verb === 'EVENT' || verb === 'AUTH') seen.writes++;
    });
  });
  return { server, url, seen, tunnels };
}

async function localProxy({ url, server, tunnels }) {
  const proxy = createServer((_request, reply) => reply.writeHead(403).end());
  proxy.on('connect', (request, source, head) => {
    if (request.url !== new URL(url).host) return source.destroy();
    const target = connect(server.address().port, '127.0.0.1', () => {
      tunnels.add(target.localPort);
      source.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) target.write(head);
      source.pipe(target).pipe(source);
    });
    source.on('error', () => target.destroy());
    target.on('error', () => source.destroy());
    source.on('close', () => target.destroy());
    target.on('close', () => source.destroy());
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  return proxy;
}

async function policy(app, url, proxy) {
  const endpoint = proxy ? '127.0.0.1:' + proxy.address().port : '';
  const [route, assets] = await app.evaluate(async ({ BrowserWindow }, { url, endpoint }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const { session } = contents;
    const studio = new URL(contents.getURL());
    // Let the Studio load its lazy worker and Wasm assets from its own HTTP port.
    const proxyBypassRules = '<-loopback>;' + studio.host;
    await session.setProxy(endpoint
      ? { mode: 'fixed_servers', proxyRules: endpoint, proxyBypassRules }
      : { mode: 'direct' });
    session.webRequest.onBeforeRequest({ urls: ['ws://*/*', 'wss://*/*'] }, (details, callback) => {
      callback({ cancel: !endpoint || details.url !== url });
    });
    return Promise.all([session.resolveProxy(url), session.resolveProxy(studio.href)]);
  }, { url, endpoint });
  assert.equal(route, proxy ? 'PROXY ' + endpoint : 'DIRECT');
  assert.equal(assets, 'DIRECT');
}

async function signIn(page, relay) {
  await page.evaluate(({ pubkey, relay }) => {
    if (window.wublRelay !== true) throw new Error('Missing native relay capability');
    const values = { relays: [relay], lookupRelays: [], privateRelays: [], allowPrivateHints: true };
    localStorage.setItem('wubl:nostr:settings:' + pubkey, JSON.stringify({ version: 1, values }));
  }, { pubkey: profile.pubkey, relay });
  await page.locator('[data-nostr-signin-open]').first().click();
  await page.locator('[data-nostr-adapter="readonly"]').click();
  await page.locator('[data-nostr-field="person"]').fill(npubEncode(profile.pubkey));
  await page.locator('[data-nostr-action="continue"]').click();
  await page.locator('[data-nostr-account]').filter({ hasText: name }).waitFor({ timeout: 20000 });
}

async function exercise(proxied) {
  const relay = await fixture();
  const { server, url, seen } = relay;
  let app, proxy;
  try {
    if (proxied) proxy = await localProxy(relay);
    app = await launch('desktop', { simulated: true });
    const { page } = app;
    await policy(app.app, url, proxy);
    const before = await page.evaluate(() => window.__wubl.studio.audibleFrame);
    await signIn(page, url);
    assert.ok(seen.requests > 0);
    assert.deepEqual([...seen.origins], [new URL(page.url()).origin]);
    assert.equal(seen.direct > 0, !proxied);
    assert.equal(seen.proxied > 0, proxied);
    assert.equal(seen.writes, 0);
    await page.locator('[data-nostr-signout]').click();
    for (let i = 0; server.clients.size && i < 50; i++) await delay(50);
    assert.equal(server.clients.size, 0);
    await page.waitForFunction(frame => window.__wubl.studio.audibleFrame > frame, before);
    assert.deepEqual(app.errors, []);
    console.log('Packaged profile read and sign-out passed', seen);
  } finally {
    await app?.close();
    for (const socket of server.clients) socket.terminate();
    await new Promise(resolve => server.close(resolve));
    if (proxy) await new Promise(resolve => proxy.close(resolve));
  }
}

await exercise(false);
await exercise(true);
