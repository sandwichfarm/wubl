import { createHost } from './host.js';
import { workload } from './workload.js';

const offer = { format: 'example.stereo', ticksPerSecond: 48000, capacity: 256 };
const check = (v, message) => { if (!v) throw new Error(message); };

function controller(host, fail, id, view, spec) {
  const latches = new Map();
  const closed = [];
  const scope = {
    id, view, closed, pending: new Map(), expected: 0, index: 0, effect: false,
    receive: () => { throw new Error('result outside active work'); },
    wait(op) {
      check(!latches.has(op), 'duplicate signal waiter');
      const latch = Promise.withResolvers();
      latches.set(op, latch);
      return latch.promise;
    },
    control(op, signal) {
      const ready = scope.wait(op);
      check(scope.handle.signal(signal), 'control refused');
      return ready;
    },
  };
  const observer = {
    onResult(result) {
      try { scope.receive(result); } catch (error) { fail(error); }
    },
    onSignal(signal) {
      const latch = latches.get(signal.op);
      if (!latch) return fail('unexpected signal ' + signal.op);
      latches.delete(signal.op);
      latch.resolve(signal);
    },
    onClosed(reason) {
      closed.push(reason);
      if (reason !== 'revoked' || !scope.retiring) fail('unexpected close ' + reason);
    },
  };
  const handle = host.flow.open(id, spec, observer);
  check(handle && handle.format === spec.format && handle.capacity === spec.capacity &&
    handle.ticksPerSecond === spec.ticksPerSecond && handle.outstanding === 0, 'invalid open');
  scope.handle = handle;
  return scope;
}

function retire(slot) {
  slot.retiring = true;
  const h = slot.handle;
  slot.view.revoke();
  slot.view.revoke();
  check(slot.closed.join(',') === 'revoked' && h.outstanding === 0, 'retirement count');
  check(!h.signal(null) && !h.close() && h.pull(0, 512, null) === null, 'stale handle');
  check(!slot.view.frame.iframe.isConnected, 'withdrawn document still connected');
}

async function transferEcho(slot, held, payload, bits) {
  const { handle: h } = slot;
  const { raw } = payload;
  const options = { transfer: [raw] };
  const moved = slot.wait('moved');
  const reply = Promise.withResolvers();
  slot.receive = r => reply.resolve(r);
  const c = h.pull(1024, 512, payload, options);
  check(c && !held.includes(c) && raw.byteLength === 0 && h.outstanding === 2, 'credit reuse');
  const [snapshot, answer] = await Promise.all([moved, reply.promise]);
  const data = answer.payload;
  check(snapshot.accepted && snapshot.bytes === 0 && answer.id === c && h.outstanding === 1, 'handoff');
  check(data.samples instanceof Float32Array && data.samples === data.alias && data.raw === data.samples.buffer &&
    data.samples.byteOffset === 4 && data.samples.length === 4 && data.raw.byteLength === 24 &&
    new Uint32Array(data.raw).every((word, i) => word === bits[i]), 'binary identity, view offset or bit mismatch');
  return snapshot;
}

async function proveCredit(slot) {
  const h = slot.handle;
  const a = h.pull(0, 512, { hold: true });
  const b = h.pull(512, 512, { hold: true });
  check(a && b && a !== b && h.outstanding === 2, 'credit reservation');
  const bits = [13, 0x7fa12345, 0x80000000, 1, 0x3e000001, 6];
  const raw = Uint32Array.from(bits).buffer;
  const samples = new Float32Array(raw, 4, 4);
  const payload = { raw, samples, alias: samples };
  const options = { transfer: [raw] };
  check(h.pull(1024, 512, payload, options) === null && raw.byteLength === 24, 'capacity and ownership');
  check(h.cancel(a) && !h.cancel(a) && h.outstanding === 1, 'credit cancellation');
  const after = await slot.control('cancel', { op: 'cancel' });
  check(after.cancelled === a && after.cancels === 1 && !after.accepted, 'late answer accepted');
  const snapshot = await transferEcho(slot, [a, b], payload, bits);
  const attested = await slot.control('report', { op: 'report' });
  check(!attested.privateEvent && attested.pulls === 3 && attested.cancels === 1 &&
    attested.held === 2 && attested.echoed === 1 && !attested.sent && !attested.receivedInput,
    'credit probe guest accounting');
  slot.receipt = { pulls: attested.pulls, held: attested.held, cancels: attested.cancels,
    echoed: attested.echoed, pendingAtRetirement: h.outstanding, refused: 1, lateReplyRefused: !after.accepted,
    senderDetached: raw.byteLength === 0, guestDetached: snapshot.bytes === 0 };
}

export async function makeFixture({ count, event, html }) {
  const started = performance.now();
  const bytes = new TextEncoder().encode(html);
  const parent = document.querySelector('main');
  const stopped = Promise.withResolvers();
  let fault;
  let helloCount = 0;
  let denied = 0;
  let approved = 0;
  const seen = new WeakSet();
  const observed = new WeakSet();
  const fail = err => {
    if (!fault) {
      fault = String(err);
      stopped.resolve();
    }
  };
  async function until(operation, detail) {
    let timer;
    try {
      const result = await Promise.race([operation, stopped.promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout during ' + detail)), 30000);
      })]);
      if (fault) throw new Error(fault);
      return result;
    } finally { clearTimeout(timer); }
  }
  function hello(event) {
    if (event.origin !== 'null' || event.ports.length !== 1 || event.data?.type !== 'napplet.hello' ||
        seen.has(event.source) || observed.has(event.ports[0])) {
      fail('non-opaque, repeated or unexpected handoff');
      return;
    }
    ++helloCount;
    seen.add(event.source);
    observed.add(event.ports[0]);
  }
  window.addEventListener('message', hello);
  const host = createHost({ authorize(id, spec) {
    const ok = /^frame-[0-9]+$/.test(id) && spec.format === offer.format &&
      spec.ticksPerSecond === offer.ticksPerSecond && (spec.capacity === 2 || spec.capacity === offer.capacity);
    if (ok) ++approved; else ++denied;
    return ok;
  } });

  async function negativeControls() {
    const corrupt = bytes.slice();
    corrupt[corrupt.length - 2] ^= 1;
    let refused = 0;
    for (const [manifest, source] of [[{ ...event, content: 'changed' }, bytes], [event, corrupt]]) {
      try {
        await host.mount('frame-0', parent, structuredClone(manifest), source);
      } catch {
        ++refused;
      }
    }
    check(refused === 2 && parent.childElementCount === 0 && !helloCount, 'artifact verification');
    return refused;
  }

  async function mount(id) {
    // Each verification receives a fresh object, including on the JS arm where
    // a verifier could otherwise cache its signature decision on the object.
    const view = await host.mount(id, parent, structuredClone(event), bytes);
    check(await view.ready, 'mount refused');
    const frame = view.frame.iframe;
    check(frame.isConnected && frame.sandbox.value === 'allow-scripts' &&
      frame.referrerPolicy === 'no-referrer' && seen.has(frame.contentWindow), 'sandbox or handoff');
    return view;
  }

  async function credits() {
    const id = 'frame-0';
    const view = await mount(id);
    const observer = { onResult() { fail('unauthorized delivery'); }, onClosed() { fail('invalid offer opened'); } };
    check(host.flow.open(id, { ...offer, format: 'denied' }, observer) === null && denied === 1, 'open policy');
    const slot = controller(host, fail, id, view, { ...offer, capacity: 2 });
    await proveCredit(slot);
    retire(slot);
    check(host.flow.open(id, offer, observer) === null, 'open after revoke');
    return slot;
  }

  const refused = await until(negativeControls(), 'manifest checks');
  const old = await until(credits(), 'credit checks');
  const beforeMount = performance.now();
  const ids = Array.from({ length: count }, (_, n) => 'frame-' + n);
  const views = await until(Promise.all(ids.map(mount)), 'mount');
  const mounted = performance.now();
  const slots = ids.map((id, i) => controller(host, fail, id, views[i], offer));
  check(old.handle.pull(0, 512, null) === null && !old.handle.signal(null), 'replacement inherited work');
  old.view.revoke();
  await until(Promise.all(slots.map(async (slot, i) => {
    const index = slot.index = Math.floor(i / 2);
    const effect = slot.effect = i % 2 === 1;
    const ack = await slot.control('bound', { op: 'configure', index, effect });
    check(ack.index === index && ack.effect === effect && ack.origin === 'null' && !ack.referrer &&
      !ack.privateEvent && ack.keys.join(',') === 'flow', 'guest capability or identity ' + JSON.stringify(ack));
  })), 'configure');
  check(helloCount === count + 1 && approved === count + 1 && denied === 1 && parent.childElementCount === count,
    'session counts');
  const setup = { count, refused, approved, denied, helloCount, mountMs: mounted - beforeMount,
    configureMs: performance.now() - mounted, totalMs: performance.now() - started,
    creditGuest: old.receipt, creditLimit: true, cancellation: true, lateReplyRefused: true, singleRetirement: true,
    aliasAndBits: true, privatePort: true, replacement: true };
  const phases = workload(slots, check, fail);
  async function finish() {
    let outputs = 0, inputs = 0, accepted = 0, cancelled = 0;
    await until(Promise.all(slots.map(async slot => {
      const report = await slot.control('report', { op: 'report' });
      check(report.index === slot.index && report.effect === slot.effect && !report.privateEvent &&
        report.pulls === slot.expected && !report.cancels && !report.held && !report.echoed &&
        report.returned === slot.expected && report.sent === slot.expected &&
        report.receivedInput === (slot.effect ? slot.expected : 0), 'guest accounting mismatch');
      accepted += report.pulls;
      cancelled += report.cancels;
      outputs += report.returned;
      inputs += report.receivedInput;
    })), 'transfer receipts');
    for (const slot of slots) retire(slot);
    check(!fault && parent.childElementCount === 0 && old.closed.length === 1, fault || 'leaked frames');
    host.destroy?.();
    window.removeEventListener('message', hello);
    return { accepted, cancelled, outputs, inputs, retired: slots.length + 1, frames: parent.childElementCount };
  }
  return {
    setup,
    measure: config => until(phases.measure(config), config.mode),
    summary: phases.summary,
    finish,
  };
}
