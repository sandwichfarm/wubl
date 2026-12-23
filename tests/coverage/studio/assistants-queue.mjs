import assert from 'node:assert/strict';
import { person } from '../../e2e/fixtures/profile-world.mjs';
import { item, hash } from '../../../packages/nostr/src/index.ts';

const relay = 'wss://queue.studio.test/';
const author = person('Queue fixture');
const sent = new WeakMap();

// Restore the same approval boundaries as a restart during a publish. In
// particular, the unsigned entry cannot borrow a signature from another job.
function jobs() {
  const now = Math.floor(Date.now() / 1000);
  const server = 'https://files.queue.test';
  const project = { x: hash(Buffer.from('{}')), size: 2, m: 'application/vnd.wubl.project+json', path: 'project.json', role: 'project' };
  const preview = { x: hash(Buffer.alloc(96)), size: 96, m: 'audio/wav', path: 'preview.wav', role: 'preview' };
  function job(id, stage, age) {
    const files = stage === 'uploading' ? [project, preview] : [project];
    const template = item(author.pk, { type: 'song', title: id, d: id, files }, now - age);
    const signed = stage === 'needs-signature' ? undefined : author.sign(template);
    const status = stage === 'partial' || stage === 'failed' ? 'failed' : 'pending';
    const relays = { [relay]: { status, attempts: status === 'pending' ? 0 : 1 } };
    if (stage === 'partial') relays['wss://accepted.studio.invalid/'] = { status: 'accepted', attempts: 1 };
    const assetKey = 'song:' + id;
    return {
      id, title: id, projectKey: assetKey, stage, createdAt: now - age, owner: author.pk,
      paused: ['queued', 'sending', 'uploading'].includes(stage), relays: Object.keys(relays), targetsResolved: true,
      entries: [{ assetKey, role: 'song', label: id, contentHash: project.x, template, signed, relays }],
      files: files.map(f => ({
        sha: f.x, size: f.size, mime: f.m, assetKeys: [assetKey],
        servers: { [server]: { status: f === preview ? 'uploading' : 'present' } },
      })),
      servers: [server], permits: [],
    };
  }
  return [
    job('approval', 'needs-signature', 2), job('queued', 'queued', 240), job('upload', 'uploading', 300),
    job('delivery', 'sending', 4000), job('missed', 'failed', 8000), job('mixed', 'partial', 90000),
  ];
}

async function restore({ pk, jobs, relay }) {
  const values = { lookupRelays: [], relays: [relay], privateRelays: [], searchRelays: [] };
  localStorage.setItem('wubl:nostr:settings:' + pk, JSON.stringify({ version: 1, values }));
  window.signAttempts = 0;
  window.nostr = {
    getPublicKey: async () => pk,
    signEvent: async () => { window.signAttempts++; throw Error('The offline extension never signs'); },
  };
  await new Promise((resolve, reject) => {
    const request = indexedDB.open('wubl-nostr', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('kv');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(jobs, 'nostr-queue:' + pk);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  });
}

export async function queueRoutes(page) {
  // The runner intercepts sockets in the page. Select Studio's fallback when
  // its background worker cannot load, keeping all relay I/O inside this mock.
  await page.route(/\/assets\/social\.worker-[^/]+\.js$/, route => route.abort());
  const ids = [];
  sent.set(page, ids);
  await page.routeWebSocket(/^wss?:/, socket => {
    socket.onMessage(raw => {
      const [type, data] = JSON.parse(String(raw));
      if (type === 'REQ') socket.send(JSON.stringify(['EOSE', data]));
      if (type !== 'EVENT') return;
      ids.push(data.id);
      if (data.tags.some(([key, value]) => key === 'd' && value === 'missed')) {
        socket.send(JSON.stringify(['OK', data.id, true, '']));
      }
    });
  });
}

const action = (row, name) => row.locator('[data-nostr-job-action="' + name + '"]').click();

async function controls(page) {
  const queue = page.locator('[data-nostr-queue]');
  const row = id => queue.locator('[data-nostr-job="' + id + '"]');
  const stage = (id, value) => queue.locator('[data-nostr-job="' + id + '"][data-nostr-job-stage="' + value + '"]').waitFor();
  await queue.locator('[data-nostr-pause-all="running"]').click();
  await queue.locator('[data-nostr-pause-all="paused"]').click();
  await row('upload').filter({ hasText: '1 of 2 files on a server' }).waitFor();
  await action(row('upload'), 'cancel');
  await stage('upload', 'cancelled');
  await action(row('upload'), 'remove');
  await action(row('queued'), 'cancel');
  await stage('queued', 'cancelled');
  await action(row('queued'), 'remove');
  await action(row('approval'), 'sign');
  await page.locator('[data-nostr-signer-prompt="batch"] [data-nostr-later]').click();
  await stage('approval', 'needs-signature');
  await action(row('approval'), 'sign');
  await page.locator('[data-nostr-one-by-one]').click();
  await stage('approval', 'signing');
  assert.equal(await row('approval').locator('[data-nostr-job-action="sign"]').count(), 0);
  await page.locator('[data-nostr-signer-prompt="review"] [data-nostr-later]').click();
  await stage('approval', 'needs-signature');
  await action(row('approval'), 'cancel');

  await action(row('delivery'), 'resume');
  await action(row('delivery'), 'pause');
  await queue.locator('[data-nostr-job="delivery"][data-nostr-job-paused]').waitFor();
  await action(row('delivery'), 'cancel');
  await stage('delivery', 'cancelled');
  await action(row('mixed'), 'open');
  await page.locator('[data-nostr-progress="mixed"]').press('Escape');
  await page.locator('[data-nostr-progress]').waitFor({ state: 'detached' });
  // With MIX focused Enter activates the queue button. In GROOVE it launches a clip.
  await page.keyboard.press('3');
  await action(row('mixed'), 'open');
  await page.locator('[data-nostr-progress="mixed"]').waitFor();
  await row('mixed').locator('[data-nostr-job-action="hide"]').press('Enter');
  await page.locator('[data-nostr-progress]').waitFor({ state: 'detached' });
  await stage('mixed', 'partial');
  await action(row('mixed'), 'ignore');
  await stage('mixed', 'published');
  await action(row('missed'), 'retry');
  await stage('missed', 'published');
  assert.equal(await queue.locator('[data-nostr-job]').count(), 4);
  await row('missed').locator('[data-nostr-job-action="remove"]').press('Escape');
  await queue.waitFor({ state: 'detached' });
}

export async function restoredQueue(page) {
  const work = jobs();
  await page.evaluate(restore, { pk: author.pk, jobs: work, relay });
  await page.locator('[data-nostr-signin-open]').first().click();
  await page.locator('[data-nostr-adapter=extension]').click();
  await page.locator('[data-nostr-account]').waitFor();
  await page.locator('[data-nostr-close]').click();
  await page.locator('[data-nostr-queue-chip]').waitFor();
  await page.keyboard.press('Meta+Shift+U');
  await controls(page);
  assert.equal(await page.evaluate(() => window.signAttempts), 0);
  const event = id => work.find(job => job.id === id).entries[0].signed.id;
  assert.ok(sent.get(page).includes(event('missed')));
  assert.ok(sent.get(page).every(id => id === event('missed') || id === event('delivery')));
  await page.locator('[data-nostr-account-button]').click();
  await page.locator('[data-nostr-signout]').click();
  await page.locator('[data-nostr-close]').click();
}
