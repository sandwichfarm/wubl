// Exercise first messages on the exact packaged workers while fetching Wasm is slow.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const startupWorkers = ['sink-worker', 'runtime-sink-worker', 'wav.worker', 'stretch.worker'];

function entry(dist, name) {
  const assets = join(dist, 'assets');
  const match = readdirSync(assets).filter(file => file.startsWith(name + '-')
    && /^[\w-]{8}\.js$/.test(file.slice(name.length + 1)));
  // A dynamic ?worker import also emits a small constructor for the main thread.
  const entries = match.filter(file => match.length === 1 || !readFileSync(join(assets, file), 'utf8').includes('new Worker('));
  assert.equal(entries.length, 1, 'Expected one worker for ' + name);
  return 'assets/' + entries[0];
}

// A Studio worker can ask for code the page has already compiled. Time the
// request and reply, and keep the page's original compilation outside the probe.
async function exchange({ file, name, library, handoff, init }) {
  const module = library ? await WebAssembly.compileStreaming(fetch(library)) : null;
  const started = performance.now();
  let firstMs, requests = 0;
  const worker = new Worker(file, { type: 'module', name: library ? 'wubl-' + name : '' });
  if (module) worker.addEventListener('message', event => {
    if (event.data !== 'wubl:engine-module') return;
    event.stopImmediatePropagation();
    requests++;
    event.ports[0].postMessage(handoff === 'share' ? module : null);
  }, true);
  let port = worker;
  if (init) {
    const { port1, port2 } = new MessageChannel();
    // Queue the port and first pings immediately, before Kehto has finished
    // initializing the worker or the engine has finished loading.
    worker.postMessage(init);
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
      let ready = !init;
      const finish = () => {
        if (!ready || received.length !== 3) return;
        clearTimeout(timer);
        resolve();
      };
      worker.onerror = event => reject(Error(name + ' ' + event.message));
      if (init) worker.onmessage = ({ data }) => {
        if (data.t === 'fatal') reject(Error(data.code + ' ' + data.detail));
        if (data.t === 'ready') ready = true;
        finish();
      };
      port.onmessage = ({ data }) => {
        firstMs ??= performance.now() - started;
        received.push(data.pcm ? { job: data.job, id: data.id, pcm: [...data.pcm] } : data);
        if (received.length === 2) send(3);
        finish();
      };
      send(1);
      send(2);
    });
    return { received, requests, firstMs, allMs: performance.now() - started };
  } finally {
    if (port !== worker) port.close();
    worker.terminate();
  }
}

// A host with no registered guests, remote services, grants or persisted data.
// The combined sink installs its media listener in Kehto's setup callback.
function runtimeInit() {
  return {
    t: 'init', services: [], placed: [], persisted: [],
    mainOnly: { permissions: false, legacyFirewall: false, filterNappletMessage: false },
    policy: {
      rpcTimeoutMs: 60000, revokeDeadlineMs: 2000, activityIntervalMs: 16,
      serviceStartTimeoutMs: 10000, servicePlanTimeoutMs: 10000, maxPendingServiceRequests: 4096,
    },
    snapshot: {
      userPubkey: null, hasSigner: false, nappUpdateBehavior: 'banner',
      relayConfig: { discovery: [], super: [], outbox: [] }, nip66Suggestions: null, defaultRelayTier: [],
      relayPoolAvailable: false, workerRelayAvailable: false, workerRelayCount: false,
      relayPoolCount: false, dmAvailable: false, observers: [],
    },
  };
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

export async function workerStart({ browser, name, dist, host, hold, handoff = 'cold' }) {
  const context = await browser.newContext({ proxy: host.proxy, serviceWorkers: 'block' });
  try {
    await host.fence(context);
    const wasm = [];
    await context.route('**/*.wasm', async route => {
      wasm.push(new URL(route.request().url()).pathname.split('/').pop());
      if (hold) await delay(hold);
      await route.fallback();
    });
    await context.route(host.url, route => route.fulfill({ contentType: 'text/html', body: '<link rel="icon" href="data:,">' }));
    const page = await context.newPage();
    await page.goto(host.url);
    const library = handoff === 'cold' ? null : host.modules.find(m => m.exports.includes('compiledEngine'))?.url;
    if (handoff !== 'cold') assert.ok(library, 'No shareable engine');
    // Benchmark arms can serve several fresh browser contexts from one host.
    const previous = host.downloads.get(library) ?? 0;
    const { received, requests, firstMs, allMs } = await page.evaluate(exchange, {
      name, file: entry(dist, name), library, handoff,
      init: name === 'runtime-sink-worker' ? runtimeInit() : undefined,
    });
    verify(name, received);
    assert.equal(requests, library ? 1 : 0, 'Engine requests from ' + name);
    if (library) {
      const downloads = handoff === 'share' ? 1 : 2;
      assert.equal(host.downloads.get(library) - previous, downloads, 'Unexpected engine downloads in ' + name);
    }
    assert.ok(wasm.length > 0, 'No Wasm request in ' + name);
    assert.ok(firstMs > 0 && firstMs <= allMs);
    assert.deepEqual(host.denied, []);
    return { name, handoff, requests, wasm, firstMs, allMs };
  } finally {
    await context.close();
  }
}
