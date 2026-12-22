// Exercise first messages on the exact packaged workers while fetching Wasm is slow.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { distribution } from './fixtures/static-distribution.mjs';
import { launchBrowser } from './fixtures/static-probe.mjs';

const dist = resolve(process.env.DIST || 'apps/studio/dist');
const assets = join(dist, 'assets');

function entry(name) {
  const match = readdirSync(assets).filter(file => file.startsWith(name + '-')
    && /^[\w-]{8}\.js$/.test(file.slice(name.length + 1)));
  // A dynamic ?worker import also emits a small constructor for the main thread.
  const entries = match.filter(file => match.length === 1 || !readFileSync(join(assets, file), 'utf8').includes('new Worker('));
  assert.equal(entries.length, 1, 'Expected one worker for ' + name);
  return 'assets/' + entries[0];
}

// Runs inside an empty same-origin document. No Studio state or other worker can prime the cache.
async function exchange({ file, name }) {
  const worker = new Worker(file, { type: 'module' });
  let port = worker;
  if (name === 'runtime-sink-worker') {
    const { port1, port2 } = new MessageChannel();
    worker.postMessage({ t: 'media-port', name: 'wubl-sink-control', port: port2 }, [port2]);
    port = port1;
  }
  const send = id => {
    if (name === 'wav.worker') return port.postMessage({ t: 'call', id, op: 'measure', args: ['absent', 'CC0-1.0'] });
    if (name === 'stretch.worker') {
      const pcm = new Float32Array([0.75, -0.5, 0.25, 0]);
      port.postMessage({ job: id, pcm, ratio: 1 }, [pcm.buffer]);
      if (pcm.byteLength) throw Error('Expected the input buffer to transfer');
      return;
    }
    port.postMessage({ t: 'ping', id });
  };
  const received = [];
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(name + ' lost a message after ' + received.length + ' replies')), 15000);
      worker.onerror = event => reject(Error(name + ' ' + event.message));
      port.onmessage = ({ data }) => {
        received.push(data.pcm ? { job: data.job, id: data.id, pcm: [...data.pcm] } : data);
        if (received.length === 2) send(3);
        if (received.length === 3) {
          clearTimeout(timer);
          resolve();
        }
      };
      send(1);
      send(2);
    });
    return received;
  } finally {
    if (port !== worker) port.close();
    worker.terminate();
  }
}

function verify(name, rows) {
  const ids = [1, 2, 3];
  if (name === 'stretch.worker') {
    const pcm = [0.75, -0.5, 0.25, 0];
    const id = 'sha256:' + createHash('sha256').update(new Float32Array(pcm)).digest('hex');
    assert.deepEqual(rows.sort((a, b) => a.job - b.job), ids.map(job => ({ job, id, pcm })));
  } else if (name === 'wav.worker') {
    assert.deepEqual(rows.sort((a, b) => a.id - b.id), ids.map(id => ({ t: 'done', id, value: null })));
  } else {
    assert.deepEqual(rows, ids.map(id => ({ t: 'pong', id })));
  }
}

async function check(browser, name) {
  const host = await distribution(dist, '/app/');
  const context = await browser.newContext({ proxy: host.proxy, serviceWorkers: 'block' });
  try {
    await host.fence(context);
    let slowed = 0;
    await context.route('**/*.wasm', async route => {
      slowed++;
      await delay(150);
      await route.fallback();
    });
    await context.route(host.url, route => route.fulfill({ contentType: 'text/html', body: '<link rel="icon" href="data:,">' }));
    const page = await context.newPage();
    await page.goto(host.url);
    verify(name, await page.evaluate(exchange, { name, file: entry(name) }));
    assert.ok(slowed > 0, 'No Wasm delayed in ' + name);
    assert.deepEqual(host.denied, []);
    console.log(name, 'received cold and warm messages with', slowed, 'delayed Wasm fetches');
  } finally {
    await context.close();
    host.close();
  }
}

for (const engine of (process.env.WUBL_ENGINES || 'chromium').split(',')) {
  const browser = await launchBrowser(engine.trim());
  try {
    for (const name of ['sink-worker', 'runtime-sink-worker', 'wav.worker', 'stretch.worker']) await check(browser, name);
  } finally {
    await browser.close();
  }
}
