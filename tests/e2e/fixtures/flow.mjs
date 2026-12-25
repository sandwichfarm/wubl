// Installed by Playwright before the trusted prelude. Keep counters, never a
// reference to a private port, payload or guest buffer on the test surface.
import assert from 'node:assert/strict';

// Install before the trusted prelude binds postMessage. Queue completed
// replies only inside the selected sandbox. Delaying a request in the
// Studio would leave the FLOW deadline and available credit untested.
export function prepareReplyHold() {
  if (self === top) return;
  const send = MessagePort.prototype.postMessage;
  let queue, first;
  MessagePort.prototype.postMessage = function (message, ...options) {
    if (!queue || message?.type !== 'flow.pull.result' || message.payload?.type !== 'block') {
      return send.call(this, message, ...options);
    }
    first ??= performance.now();
    const transfer = options[0]?.transfer ?? options[0] ?? [];
    const copy = structuredClone({ message, transfer }, { transfer });
    queue.push(() => send.call(this, copy.message, copy.transfer));
  };
  window.__holdReplies = hold => {
    if (hold) { queue = []; first = undefined; return; }
    const pending = queue;
    queue = undefined;
    const ms = performance.now() - first;
    for (const deliver of pending) deliver();
    return { ms, count: pending.length };
  };
}

export async function holdReplies(page, instance) {
  const element = await page.locator('iframe[data-instance="' + instance + '"]').elementHandle();
  const frame = await element.contentFrame();
  await frame.evaluate(() => window.__holdReplies(true));
  return () => frame.evaluate(() => window.__holdReplies(false));
}

export function observeFlow() {
  if (self === top) return;
  const counts = { opened: 0, pulls: 0, results: 0, transfers: 0, detached: 0, marker: '', other: [] };
  Object.defineProperty(window, '__flowCounts', { value: counts });
  const Channel = window.MessageChannel;
  window.MessageChannel = class extends Channel {
    constructor() {
      super();
      this.port1.addEventListener('message', ({ data }) => {
        if (typeof data?.type !== 'string') return;
        if (data.type.startsWith('inc.')) counts.other.push(data.type);
        if (data.type === 'flow.opened') counts.opened++;
        if (data.type === 'flow.pull') {
          counts.pulls++;
          if (data.payload.type !== 'render' || data.payload.t0 !== data.start || data.payload.frames !== data.length)
            counts.other.push('unexpected interval');
        }
      });
    }
  };
  const send = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (envelope, ...options) {
    const { type, payload } = envelope ?? {};
    if (type?.startsWith?.('inc.')) counts.other.push(type);
    if (type === 'flow.signal') {
      if (payload?.type === 'hello') counts.marker = payload.transport;
      if (payload?.type === 'block') counts.other.push('uncorrelated block');
    }
    const result = type === 'flow.pull.result' && payload?.type === 'block';
    const samples = result && payload.pcm instanceof Float32Array ? payload.pcm : null;
    const stores = options[0]?.transfer ?? options[0];
    const moved = samples && samples.byteLength && stores?.includes(samples.buffer);
    send.call(this, envelope, ...options);
    if (result) counts.results++;
    if (moved) {
      counts.transfers++;
      if (samples.byteLength === 0) counts.detached++;
    }
  };
}

export async function verifyGuest(page, instance, transport) {
  const iframe = page.locator('iframe[data-instance="' + instance + '"]');
  assert.equal(await iframe.getAttribute('sandbox'), 'allow-scripts');
  const frame = await (await iframe.elementHandle()).contentFrame();
  // A mounted effect need not have a visible surface. Its port and audio clock
  // run independently of requestAnimationFrame in the hidden document.
  await frame.waitForFunction(() => window.__flowCounts?.results || window.__flowCounts?.other.length,
    undefined, { timeout: 10000, polling: 50 });
  const snapshot = await frame.evaluate(() => ({
    ...window.__flowCounts, exposed: Object.keys(window.napplet),
    legacy: 'inc' in window.napplet && Object.hasOwn(window.napplet, 'inc'),
    adapter: Object.getOwnPropertyNames(window.napplet.inc),
    channel: Object.getOwnPropertyNames(window.napplet.inc.channel),
  }));
  assert.deepEqual(snapshot.exposed, ['flow']);
  assert.equal(snapshot.legacy, true);
  assert.deepEqual(snapshot.adapter, ['channel']);
  assert.deepEqual(snapshot.channel, ['onOpened']);
  assert.equal(snapshot.marker, transport);
  assert.equal(snapshot.opened, 1);
  assert.deepEqual(snapshot.other, []);
  assert.ok(snapshot.pulls >= snapshot.results && snapshot.results > 0);
  assert.equal(snapshot.transfers, transport === 'flow' ? snapshot.results : 0);
  assert.equal(snapshot.detached, snapshot.transfers);
  return snapshot;
}
