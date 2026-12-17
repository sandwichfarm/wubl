// From the repository root, with Playwright's Chromium installed: node packages/nostr/test/browser.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import { chromium } from 'playwright';

const signed = finalizeEvent({
  kind: 30002, content: '', created_at: 100, tags: [['d', 'wubl'], ['relay', 'wss://music.invalid']],
}, generateSecretKey());

const bundle = await build({
  stdin: {
    contents: "export * from './index.ts'; export * from './web.ts'; export * from './sigport.ts'; export { guest } from '@sigport/core/adapters/guest';",
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
  },
  platform: 'browser', format: 'iife', globalName: 'wublNostr', write: false, bundle: true, target: 'es2023',
});
const wasm = readFileSync(new URL(import.meta.resolve('sql.js/dist/sql-wasm-browser.wasm')));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const origin = 'https://catalog.wubl.invalid';
  // Fulfill every request locally. A new browser context gets its own temporary IndexedDB.
  await page.route('**/*', route => {
    switch (route.request().url()) {
      case origin + '/': return route.fulfill({ contentType: 'text/html', body: '<script src="/web.js"></script>' });
      case origin + '/web.js': return route.fulfill({
        contentType: 'application/javascript', body: Buffer.from(bundle.outputFiles[0].contents),
      });
      case origin + '/sql-wasm-browser.wasm': return route.fulfill({ contentType: 'application/wasm', body: wasm });
      default: return route.abort();
    }
  });
  await page.goto(origin);
  const { items, reviews, inserted } = await page.evaluate(async event => {
    const storage = await new Promise((resolve, reject) => {
      const req = indexedDB.open('portable');
      req.onupgradeneeded = () => req.result.createObjectStore('wubl');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const transaction = fn => new Promise((resolve, reject) => {
      const tx = storage.transaction('wubl', 'readwrite');
      const req = fn(tx.objectStore('wubl'));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
    const options = {
      locateFile: path => '/' + path,
      persistence: {
        load: () => transaction(store => store.get('db')),
        save: bytes => transaction(store => store.put(bytes, 'db')),
      },
    };
    const catalog = await wublNostr.openWebCatalog(options);
    if (!await wublNostr.warmupVerification()) throw new Error('Signature verifier unavailable in Chromium');
    catalog.ingest(event);
    const reviews = [];
    const session = wublNostr.signIn({ adapters: [wublNostr.guest()], waitMs: 0 });
    await session.detect();
    await session.choose('guest');
    const pk = session.getState().active.pubkey;
    const settings = new wublNostr.Settings(pk, localStorage);
    const signing = wublNostr.sessionSigning(session, settings, request => {
      reviews.push(request.type);
      return { approved: true, skipNext: true };
    });
    for (const d of ['kick', 'snare']) {
      const sample = wublNostr.item(pk, { type: 'sample', d, title: d, subtype: 'one-shot',
        files: [wublNostr.file(d, { m: 'audio/wav', role: 'sample' })] });
      catalog.ingest(await signing.sign(sample));
    }
    session.destroy();
    await catalog.flush();
    catalog.close();
    const next = await wublNostr.openWebCatalog(options);
    const entries = next.query([{ '#d': ['wubl'] }]);
    const client = new wublNostr.NostrClient({ settings: new wublNostr.Settings(pk, localStorage), catalog: next });
    const inserted = [];
    await new Promise((resolve, reject) => {
      client.discover(wublNostr.browse({ kinds: [33575] }), { offline: true }).subscribe({
        next(change) { if (change.type === 'insert') inserted.push(change.row.entry.data.title); },
        error: reject, complete: resolve,
      });
    });
    client.close();
    next.close();
    storage.close();
    return { items: entries, reviews, inserted };
  }, signed);
  assert.equal(items.length, 1);
  assert.equal(items[0].event.id, signed.id);
  assert.deepEqual(items[0].data.relays, ['wss://music.invalid/']);
  assert.deepEqual(reviews, ['sample']);
  assert.deepEqual(inserted.sort(), ['kick', 'snare']);
  console.log('Verified Sigport signing, review preferences, browser SQLite, IndexedDB and offline discovery after reopen.');
} finally {
  await browser.close();
}
