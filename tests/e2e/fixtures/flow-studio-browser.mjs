import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { distribution } from './static-distribution.mjs';
import { observeStudio } from './static-probe.mjs';

const root = process.env.WUBL_ROOT || fileURLToPath(new URL('../../..', import.meta.url));
const dist = resolve(root, process.env.WUBL_DIST || process.env.DIST || 'apps/studio/dist');

export async function wake(page) {
  await page.waitForFunction(() => window.__wubl?.studio.ctx);
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.__wubl.studio.ctx.state === 'running');
}

/** Separate profile, origin and static file allowlist for every browser and base path. */
export async function visitStudio(browser, base, test, { cache = false } = {}) {
  const host = await distribution(dist, base);
  const errors = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 }, proxy: host.proxy, serviceWorkers: cache ? 'allow' : 'block',
    });
    try {
      await host.fence(context);
      await context.addInitScript(observeStudio, []);
      const page = await context.newPage();
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(host.url);
      await wake(page);
      const result = await test(page, host);
      assert.deepEqual(errors, []);
      assert.deepEqual(host.denied, []);
      return result;
    } finally { await context.close(); }
  } finally { host.close(); }
}

// This disposable origin models a static host whose files are already stored
// locally. Studio itself registers no service worker. Never fetch on a miss.
function cachedFiles() {
  const served = [];
  self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
  self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
  self.addEventListener('message', event => event.ports[0].postMessage(served));
  self.addEventListener('fetch', event => {
    served.push(event.request.url);
    event.respondWith(caches.match(event.request).then(response => response ?? Response.error()));
  });
}

/** Cache only previously used paths, then shut down both the origin and its rejecting proxy. */
export async function disconnectedReload(page, host) {
  const urls = [...host.served];
  const worker = host.cacheWorker(cachedFiles);
  await page.evaluate(async ({ urls, worker }) => {
    const cache = await caches.open('test-studio');
    await cache.addAll(urls);
    await navigator.serviceWorker.register(worker);
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise(resolve =>
      navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
  }, { urls, worker });
  const before = host.requests;
  host.close();
  const context = page.context();
  // Firefox's offline emulation cancels asset loads before its cache handler.
  // Start emulation there once the reload has read its local files. The actual
  // server and proxy are closed before every engine navigates.
  if (context.browser().browserType().name() !== 'firefox') await context.setOffline(true);
  await page.reload();
  await wake(page);
  assert.equal(host.requests, before);
  return new Set(urls.map(url => new URL(url, host.url).href));
}

export async function cachedRequests(page, allowed) {
  const requests = await page.evaluate(() => new Promise(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = event => resolve(event.data);
    navigator.serviceWorker.controller.postMessage('observations', [channel.port2]);
  }));
  assert.ok(requests.includes(page.url()));
  for (const url of requests) assert.ok(allowed.has(url), 'Unexpected cache lookup ' + url);
  return requests.length;
}
