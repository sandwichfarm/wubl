// Installed by Playwright before the trusted prelude. Keep counters, never a
// reference to a private port, payload or guest buffer on the test surface.
import assert from 'node:assert/strict';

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
  await frame.waitForFunction(() => window.__flowCounts?.results || window.__flowCounts?.other.length,
    undefined, { timeout: 10000 });
  const snapshot = await frame.evaluate(() => ({
    ...window.__flowCounts, exposed: Object.keys(window.napplet), grant: 'inc' in window.napplet,
    channel: Object.keys(window.napplet.inc.channel),
  }));
  assert.deepEqual(snapshot.exposed, ['flow']);
  assert.equal(snapshot.grant, false);
  assert.deepEqual(snapshot.channel, ['onOpened']);
  assert.equal(snapshot.marker, transport);
  assert.equal(snapshot.opened, 1);
  assert.deepEqual(snapshot.other, []);
  assert.ok(snapshot.pulls >= snapshot.results && snapshot.results > 0);
  assert.equal(snapshot.transfers, transport === 'flow' ? snapshot.results : 0);
  assert.equal(snapshot.detached, snapshot.transfers);
  return snapshot;
}
