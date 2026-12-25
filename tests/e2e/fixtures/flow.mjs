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
    if (!queue) return send.call(this, message, ...options);
    const header = message instanceof ArrayBuffer && message.byteLength >= 32 && new DataView(message);
    const block = header ? header.getUint8(0) === 1 && header.getUint8(1) === 4
      : message?.type === 'flow.pull.result' && message.payload?.type === 'block';
    if (!block) return send.call(this, message, ...options);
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
  const counts = { opened: 0, ready: 0, pulls: 0, results: 0, transfers: 0, detached: 0, marker: '', other: [] };
  Object.defineProperty(window, '__flowCounts', { value: counts });
  const pending = new Map();
  let generation;

  // Read only scalar fields. This observer is deliberately independent of the
  // binding's decoder. A valid interval and length must come back exactly once.
  function header(buffer) {
    if (buffer.byteLength < 32) {
      counts.other.push('short prefix');
      return;
    }
    const view = new DataView(buffer);
    const op = view.getUint8(1);
    const word = offset => view.getUint32(offset, true);
    const session = word(4);
    const id = word(8);
    const count = word(12);
    const start = Number(view.getBigUint64(16, true));
    const size = 32 + Math.ceil(word(24) / 8) * 8 + word(28);
    if (view.getUint8(0) !== 1 || view.getUint16(2, true) || size !== buffer.byteLength) counts.other.push('framing');
    return { op, session, id, count, start, bytes: word(28) };
  }

  function record(buffer, outgoing) {
    const fields = header(buffer);
    if (!fields) return;
    const { op, session, id, count, start, bytes } = fields;
    if (op === 1 && !outgoing) {
      counts.opened++;
      generation = session;
    }
    if (!session || generation !== session) counts.other.push('generation');
    if (op === 2 && outgoing) counts.ready++;
    if (op === 3 && !outgoing) {
      if (!id || !count || pending.has(id) || !Number.isSafeInteger(start + count)) counts.other.push('bad work');
      pending.set(id, { start, count });
      counts.pulls++;
    }
    if (op === 7 && outgoing) pending.delete(id);
    if (op !== 4 || !outgoing) return;
    const expected = pending.get(id);
    if (expected?.start !== start || expected.count !== count || bytes !== count * 8) counts.other.push('bad result');
    pending.delete(id);
    return true;
  }

  const Channel = window.MessageChannel;
  const ports = new WeakSet();
  window.MessageChannel = class extends Channel {
    constructor() {
      super();
      ports.add(this.port1);
      this.port1.addEventListener('message', ({ data }) => {
        if (data instanceof ArrayBuffer) return record(data, false);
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
  function legacy(envelope) {
    const { type, payload } = envelope ?? {};
    if (type?.startsWith?.('inc.')) counts.other.push(type);
    if (type === 'flow.signal') {
      if (payload?.type === 'hello') counts.marker = payload.transport;
      if (payload?.type === 'block') counts.other.push('uncorrelated block');
    }
    return type === 'flow.pull.result' && payload?.type === 'block';
  }
  const send = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (envelope, ...options) {
    const binary = ports.has(this) && envelope instanceof ArrayBuffer;
    const result = binary ? record(envelope, true) === true : legacy(envelope);
    if (!result) return send.call(this, envelope, ...options);
    const samples = envelope.payload?.pcm;
    const buffer = binary ? envelope : samples instanceof Float32Array && samples.buffer;
    const stores = options[0]?.transfer ?? options[0];
    const moved = buffer && buffer.byteLength && stores?.includes(buffer);
    send.call(this, envelope, ...options);
    counts.results++;
    if (moved) {
      counts.transfers++;
      if (buffer.byteLength === 0) counts.detached++;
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
  const snapshot = await frame.evaluate(() => ({ ...window.__flowCounts }));
  if (transport === 'flow') {
    const facade = await frame.evaluate(() => ({
      names: Object.keys(window.flow).sort(), frozen: Object.isFrozen(window.flow), napplet: 'napplet' in window,
    }));
    assert.deepEqual(facade, { names: ['define', 'signal'], frozen: true, napplet: false });
    assert.equal(snapshot.ready, 1);
    snapshot.marker = await page.evaluate(id => window.__wubl.devices.find(d => d.instanceId === id)?.hello.transport, instance);
  } else {
    const legacy = await frame.evaluate(() => ({
      exposed: Object.keys(window.napplet),
      legacy: 'inc' in window.napplet && Object.hasOwn(window.napplet, 'inc'),
      adapter: Object.getOwnPropertyNames(window.napplet.inc),
      channel: Object.getOwnPropertyNames(window.napplet.inc.channel),
    }));
    assert.deepEqual(legacy, { exposed: ['flow'], legacy: true, adapter: ['channel'], channel: ['onOpened'] });
    assert.equal(snapshot.ready, 0);
  }
  assert.equal(snapshot.marker, transport);
  assert.equal(snapshot.opened, 1);
  assert.deepEqual(snapshot.other, []);
  assert.ok(snapshot.pulls >= snapshot.results && snapshot.results > 0);
  assert.equal(snapshot.transfers, transport === 'flow' ? snapshot.results : 0);
  assert.equal(snapshot.detached, snapshot.transfers);
  return snapshot;
}
