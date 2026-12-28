// Copied into the host package only in the instrumented build shared by I and R.
// No guest or session code runs here. Original endpoints keep their own checks.
type Native = {
  id: number;
  data?: ArrayBuffer;
  auxiliary?: ArrayBuffer;
  meta?: unknown;
  signals?: ArrayBuffer[];
};
type Packet = Native | ArrayBuffer;

function counts() {
  return { sent: 0, returned: 0, bytes: 0, controls: 0, controlBytes: 0 };
}

const total = counts();
const endpoints = { local: 0, remote: 0 };
const claimed = new WeakSet<MessagePort>();
let windowCounts = counts();
let active = false;
let channels = 0;
let mounts = 0;
let faults = 0;

function summarize(stats: ReturnType<typeof counts>) {
  const { sent, returned, controls, bytes, controlBytes } = stats;
  return { ...stats, pending: sent - returned, turns: sent + returned + controls, transferredBytes: bytes + controlBytes };
}

Object.defineProperty(globalThis, '__wublRelay', { value: Object.freeze({
  begin() {
    windowCounts = counts();
    channels = 0;
    active = true;
  },
  end() { active = false; },
  snapshot() {
    return { ...summarize(windowCounts), channels, mounts, faults, endpoints: { ...endpoints }, cumulative: summarize(total) };
  },
}) });

// Keep one transfer list per port. It is consumed synchronously by the native
// post, which also rejects aliases. Browser-internal clone sizes are opaque.
function prepare(packet: Native, transfers: ArrayBuffer[]) {
  const { data, auxiliary, meta, signals } = packet;
  if (data !== undefined) transfers.push(data);
  if (auxiliary !== undefined) transfers.push(auxiliary);
  if (meta instanceof ArrayBuffer) transfers.push(meta);
  if (signals !== undefined) {
    if (!Array.isArray(signals) || signals.length > 64) throw new RangeError('Unexpected signal list');
    transfers.push(...signals);
  }
  let bytes = 0;
  for (let i = 0; i < transfers.length; i++) {
    const span = transfers[i];
    if (!(span instanceof ArrayBuffer)) throw new TypeError('Expected an ArrayBuffer');
    bytes += span.byteLength;
  }
  return bytes;
}

// One generation per port, with increasing, non-wrapping ordinals. Two
// boundaries separate drain replies from work before Play or after Stop.
// The common graph recorder independently checks each planned slot on every arm.
function sender() {
  const transfers: ArrayBuffer[] = [];
  let scope: typeof windowCounts | undefined;
  let first = 0, last = 0;
  return function send(next: MessagePort, outgoing: boolean, packet: Packet) {
    const control = packet instanceof ArrayBuffer;
    let bytes: number;
    try {
      if (control) {
        transfers.push(packet);
        bytes = packet.byteLength;
      } else bytes = prepare(packet, transfers);
      if (transfers.length) next.postMessage(packet, transfers);
      else next.postMessage(packet);
    } finally {
      transfers.length = 0;
    }
    if (control) {
      total.controls++;
      total.controlBytes += bytes;
      if (active) {
        windowCounts.controls++;
        windowCounts.controlBytes += bytes;
      }
      return;
    }
    total.bytes += bytes;
    if (outgoing) {
      total.sent++;
      if (!active) return;
      if (scope !== windowCounts) {
        channels++;
        scope = windowCounts;
        first = packet.id;
      }
      last = packet.id;
      windowCounts.sent++;
    } else {
      total.returned++;
      if (scope !== windowCounts || !(first <= packet.id && packet.id <= last)) return;
      windowCounts.returned++;
    }
    windowCounts.bytes += bytes;
  };
}

export function relayPort(bound: MessagePort, revoked: (reason: string) => void, remote?: boolean) {
  endpoints[remote ? 'remote' : 'local']++;
  // The observer supplies this before admission for FLOW_MATRIX=1 ARM=R FLOW_RELAY=1.
  const trial = (globalThis as { __flowTrial?: { relay?: boolean } }).__flowTrial;
  if (trial?.relay !== true) return;
  if (claimed.has(bound)) throw new TypeError('Endpoint already relayed');
  claimed.add(bound);
  const { port1: caller, port2: router } = new MessageChannel();
  const send = sender();
  mounts++;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    router.removeEventListener('message', toGuest);
    bound.removeEventListener('message', toHost);
    for (const port of [router, bound]) {
      port.removeEventListener('messageerror', fail);
      port.removeEventListener('close', close);
      port.close();
    }
    caller.close();
  }
  function fail() {
    faults++;
    close();
    revoked('FLOW benchmark relay failed');
  }
  function forward(next: MessagePort, outgoing: boolean) {
    return (event: MessageEvent<Packet>) => {
      if (event.ports.length) {
        for (const extra of event.ports) extra.close();
        return fail();
      }
      try {
        send(next, outgoing, event.data);
      } catch {
        fail();
      }
    };
  }
  // Retain the mounted port with its original capture-phase revocation checks.
  const toGuest = forward(bound, true);
  const toHost = forward(router, false);
  router.addEventListener('message', toGuest);
  bound.addEventListener('message', toHost);
  for (const port of [router, bound]) {
    port.addEventListener('messageerror', fail);
    port.addEventListener('close', close, { once: true });
    port.start();
  }
  return { port: caller, close };
}
