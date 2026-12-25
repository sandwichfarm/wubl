// A standalone host owns one end of the channel. The guest has no same-origin
// access and receives the close reason on that same authenticated port.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { guestPrelude } from '../../../packages/host/test/guest-prelude.ts';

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

// Both envelopes reach the binding. The guest tries to return the newer
// block first. A channel can only identify a block by its clock.
function olderGuest() {
  const api = window.napplet;
  if (!('inc' in api && Object.hasOwn(api, 'inc'))) throw Error('Missing listener');
  const order = [];
  let late;
  api.inc.channel.onOpened(channel => {
    channel.on(({ payload }) => {
      const sample = payload.input[0];
      order.push('render ' + sample);
      const answer = () => {
        order.push('reply ' + sample);
        channel.emit({ type: 'block', t0: 0, frames: 1, pcm: payload.input });
      };
      if (sample < 0) late = answer;
      else queueMicrotask(() => { answer(); channel.emit({ type: 'state', order }); });
    });
  });
  // Observe delivery via FLOW, independently of dispatch to the old listener.
  api.flow.onOpened(handle => handle.onPull(({ id }) => {
    if (id === 'retry') queueMicrotask(() => queueMicrotask(() => late()));
  }));
}

function installFrame(html) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  window.received = [];
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('Missing hello')), 5000);
    window.addEventListener('message', event => {
      clearTimeout(timeout);
      if (event.source !== frame.contentWindow || event.origin !== 'null'
        || event.data.type !== 'napplet.hello' || event.ports.length !== 1) reject(Error('Invalid hello'));
      else resolve(event.ports[0]);
    }, { once: true });
    frame.srcdoc = html;
    document.body.append(frame);
  });
}

function retire(port, reason) {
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
}

function retry(port) {
  const flowId = 'repeat';
  port.onmessage = ({ data }) => {
    const { type, id, payload } = data;
    if (type === 'flow.pull.result') window.received.push([type, id, ...payload.pcm]);
    else if (type === 'flow.signal') {
      window.received.push([type, payload.order]);
      port.postMessage({ type: 'flow.closed', flowId, reason: 'closed' });
      port.close();
    } else throw Error('Unexpected guest message');
  };
  const render = (id, sign) => {
    const input = Float32Array.of(sign, -sign);
    const payload = { type: 'render', t0: 0, frames: 1, events: [], input };
    port.postMessage({ type: 'flow.pull', flowId, id, start: 0, length: 1, payload }, [input.buffer]);
  };
  port.postMessage({ type: 'flow.opened', format: 'wubl.device', ticksPerSecond: 48000, capacity: 256, flowId });
  render('original', -1);
  port.postMessage({ type: 'flow.cancel', flowId, pullId: 'original', reason: 'cancelled' });
  render('retry', 1);
}

export async function standaloneHost(browser) {
  const script = fileURLToPath(new URL('../../../packages/shim/src/prelude.ts', import.meta.url));
  const result = await build({ entryPoints: [script], bundle: true, write: false, format: 'iife', minify: true });
  const shim = '<script>' + result.outputFiles[0].text + '\n';
  const html = shim + '(' + guest + ')()</script>';
  // A browser reporting peer loss also gives revoked. Check a distinct
  // explicit reason so that fallback alone cannot satisfy this test.
  for (const reason of ['revoked', 'overloaded']) await checkFrame(browser, html, reason);
  for (const boot of [shim + "window.WublShim.install({ domains: ['flow'] });</script>", guestPrelude()]) {
    await checkFrame(browser, boot + '<script>(' + olderGuest + ')()</script>');
  }
}

async function checkFrame(browser, html, reason) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    const url = 'https://standalone.invalid/';
    await page.route('**/*', route => route.request().url() === url
      ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' })
      : route.abort());
    await page.goto(url);
    const port = await page.evaluateHandle(installFrame, html);
    if (reason) await port.evaluate(retire, reason);
    else await port.evaluate(retry);
    await page.waitForFunction(() => window.received.length >= 2, null, { timeout: 5000 });
    if (reason) await checkTerminal(page, reason);
    else assert.deepEqual(await page.evaluate(() => window.received), [
      ['flow.pull.result', 'retry', 1, -1],
      ['flow.signal', ['render -1', 'reply -1', 'render 1', 'reply 1']],
    ]);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function checkTerminal(page, reason) {
  const [frame] = page.mainFrame().childFrames();
  await frame.waitForFunction(() => window.shutdown.reasons.length, null, { timeout: 5000 });
  assert.deepEqual(await page.evaluate(() => window.received), [['individual', 'first', 0.125, -0.75], 'pending']);
  assert.deepEqual(await frame.evaluate(() => window.shutdown), {
    sent: true, detached: true, leakedPort: false, reasons: [reason], retained: reason, late: false, bytes: 8, signal: false,
  });
}
