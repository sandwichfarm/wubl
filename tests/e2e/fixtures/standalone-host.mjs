// A standalone host owns one end of the channel. The guest has no same-origin
// access and receives the close reason on that same authenticated port.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

function guest() {
  const { flow } = window.WublShim.install({ domains: ['flow'] });
  const result = window.shutdown = { leakedPort: false, reasons: [] };
  const observe = () => { result.leakedPort ||= window.event?.currentTarget instanceof MessagePort; };
  flow.onOpened(handle => {
    observe();
    handle.onPull(({ id }) => {
      observe();
      const pcm = Float32Array.of(0.125, -0.75);
      if (id === 'first') {
        result.sent = handle.reply(id, pcm, { transfer: [pcm.buffer] });
        result.detached = pcm.byteLength === 0;
        return;
      }
      handle.onClosed(reason => {
        observe();
        result.reasons.push(reason);
        handle.onClosed(terminal => { result.retained = terminal; });
        result.late = handle.reply(id, pcm, { transfer: [pcm.buffer] });
        result.bytes = pcm.byteLength;
        result.signal = handle.signal(null);
      });
      handle.signal(id);
    });
  });
}

function installFrame({ html, reason }) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  window.received = [];
  window.addEventListener('message', event => {
    if (event.source !== frame.contentWindow || event.origin !== 'null'
      || event.data.type !== 'napplet.hello' || event.ports.length !== 1) throw Error('Invalid hello');
    const [port] = event.ports;
    const flowId = 'individual';
    port.onmessage = ({ data }) => {
      if (data.type === 'flow.pull.result') {
        window.received.push([data.flowId, data.id, ...data.payload]);
      } else if (data.type === 'flow.signal') {
        window.received.push(data.payload);
        port.postMessage({ type: 'flow.closed', flowId, reason });
        port.close();
      } else throw Error('Unexpected guest message');
    };
    port.postMessage({ type: 'flow.opened', format: 'example', ticksPerSecond: 48000, capacity: 2, flowId });
    port.postMessage({ type: 'flow.pull', flowId, id: 'first', start: 0, length: 1, payload: null });
    port.postMessage({ type: 'flow.pull', flowId, id: 'pending', start: 1, length: 1, payload: null });
  });
  frame.srcdoc = html;
  document.body.append(frame);
}

export async function standaloneHost(browser) {
  const script = fileURLToPath(new URL('../../../packages/shim/src/prelude.ts', import.meta.url));
  const result = await build({ entryPoints: [script], bundle: true, write: false, format: 'iife', minify: true });
  const html = '<script>' + result.outputFiles[0].text + '\n(' + guest + ')()</script>';
  // A browser reporting peer loss also gives revoked. Check a distinct
  // explicit reason so that fallback alone cannot satisfy this test.
  for (const reason of ['revoked', 'overloaded']) await checkTerminal(browser, html, reason);
}

async function checkTerminal(browser, html, reason) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    const url = 'https://standalone.invalid/';
    await page.route('**/*', route => route.request().url() === url
      ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' })
      : route.abort());
    await page.goto(url);
    await page.evaluate(installFrame, { html, reason });
    await page.waitForFunction(() => window.received.length === 2, null, { timeout: 5000 });
    const [frame] = page.mainFrame().childFrames();
    await frame.waitForFunction(() => window.shutdown.reasons.length, null, { timeout: 5000 });
    assert.deepEqual(await page.evaluate(() => window.received), [['individual', 'first', 0.125, -0.75], 'pending']);
    assert.deepEqual(await frame.evaluate(() => window.shutdown), {
      sent: true, detached: true, leakedPort: false, reasons: [reason], retained: reason, late: false, bytes: 8, signal: false,
    });
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}
