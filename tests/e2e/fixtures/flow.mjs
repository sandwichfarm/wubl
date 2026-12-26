// Installed by Playwright before the trusted prelude. Keep counters, never a
// reference to a private port, payload or guest buffer on the test surface.
import assert from 'node:assert/strict';
import { attachedFrame } from './attached-frame.mjs';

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
    const native = message?.op === 4 && message.data instanceof ArrayBuffer;
    const block = header ? header.getUint8(0) === 1 && header.getUint8(1) === 4
      : native || (message?.type === 'flow.pull.result' && message.payload?.type === 'block');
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
  const frame = await attachedFrame(page, element);
  await frame.evaluate(() => window.__holdReplies(true));
  return () => frame.evaluate(() => window.__holdReplies(false));
}

// Keep this independent of both production decoders. Open and Ready still
// use packed records even when processing uses separate transferable buffers.
function readPacket(message, errors) {
  if (!(message instanceof ArrayBuffer)) {
    if (message?.op !== 3 && message?.op !== 4) return;
    const { op, generation, id, start, count, data, outputBytes } = message;
    if (![id, count, start].every(Number.isSafeInteger) || id <= 0 || count <= 0 || start < 0)
      errors.push('bad interval');
    if (op === 3 && outputBytes !== count * 8) errors.push('bad reservation');
    const bytes = data instanceof ArrayBuffer ? data.byteLength : 0;
    return { op, session:generation, id, count, start, bytes, native:true };
  }
  if (message.byteLength < 32) {
    errors.push('short prefix');
    return;
  }
  const view = new DataView(message);
  const word = offset => view.getUint32(offset, true);
  const start = Number(view.getBigUint64(16, true));
  const size = 32 + Math.ceil(word(24) / 8) * 8 + word(28);
  if (view.getUint8(0) !== 1 || view.getUint16(2, true) || size !== message.byteLength) errors.push('framing');
  return { op:view.getUint8(1), session:word(4), id:word(8), count:word(12), start, bytes:word(28), native:false };
}

function installObserver(packet) {
  if (self === top) return;
  const counts = { opened: 0, ready: 0, pulls: 0, results: 0, native: 0, transfers: 0, detached: 0, marker: '', other: [] };
  Object.defineProperty(window, '__flowCounts', { value: counts });
  const pending = new Map();
  let generation;

  function acceptResult({ id, count, start, bytes, native }) {
    const expected = pending.get(id);
    if (!expected || expected.start !== start || expected.count !== count ||
      expected.native !== native || bytes !== count * 8) counts.other.push('bad result');
    if (native) counts.native++;
    pending.delete(id);
    return true;
  }

  function record(fields, outgoing) {
    const { op, session, id, count, start, native } = fields;
    if (op === 1 && !outgoing) {
      counts.opened++;
      generation = session;
    }
    if (!Number.isSafeInteger(session) || session <= 0 || generation !== session) counts.other.push('generation');
    if (op === 2 && outgoing) counts.ready++;
    if (op === 3 && !outgoing) {
      if (!id || !count || pending.has(id) || !Number.isSafeInteger(start + count)) counts.other.push('bad work');
      pending.set(id, { start, count, native });
      counts.pulls++;
    }
    if (op === 7 && outgoing) pending.delete(id);
    if (op === 4 && outgoing) return acceptResult(fields);
  }

  const Channel = window.MessageChannel;
  const ports = new WeakSet();
  window.MessageChannel = class extends Channel {
    constructor() {
      super();
      ports.add(this.port1);
      this.port1.addEventListener('message', ({ data }) => {
        const fields = packet(data, counts.other);
        if (fields) return record(fields, false);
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
    const fields = ports.has(this) && packet(envelope, counts.other);
    const result = fields ? record(fields, true) === true : legacy(envelope);
    if (!result) return send.call(this, envelope, ...options);
    const samples = envelope.payload?.pcm;
    const buffer = fields ? (fields.native ? envelope.data : envelope) : samples instanceof Float32Array && samples.buffer;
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

// Playwright runs the whole observer before the trusted prelude captures the port.
export const observeFlow = { content: `(${installObserver})(${readPacket})` };

export async function verifyGuest(page, instance, transport) {
  const iframe = page.locator('iframe[data-instance="' + instance + '"]');
  assert.equal(await iframe.getAttribute('sandbox'), 'allow-scripts');
  const frame = await attachedFrame(page, await iframe.elementHandle());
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
    assert.equal(snapshot.native, snapshot.results);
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
