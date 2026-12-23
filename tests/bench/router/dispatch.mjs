// The outer dispatcher has already accepted the port message. The delivery
// hook checks the chosen recipient and payload without posting to a second port.
import { createRouter } from './adapter.mjs';
import { createIncRuntime } from './reference.mjs';
import { prepareIncMessage as prepare } from './inc.mjs';
import init, { WebRouter } from './router.js';
import initProbe, { Handoff } from './handoff.js';

await init();
await initProbe();

function packets(kind, channelId) {
  const pcm = new Float32Array(2 * 512).fill(0.25);
  return Array.from({ length: 64 }, (_, i) => {
    const t0 = 48000 + i * 512;
    const render = { type: 'render', t0, frames: 512, bpm: 120, playing: true, events: [] };
    const block = { type: 'block', t0, frames: 512, pcm, ms: 0.125 };
    const payload = kind === 'block' ? block : kind === 'insert' ? { ...render, input: pcm } : render;
    return structuredClone({ type: 'inc.channel.emit', channelId, payload });
  });
}

function recording() {
  let opened, target, sender, payload, deliveries = 0;
  const hooks = {
    crypto,
    sendToNapplet(id, message) {
      if (message.type === 'inc.channel.opened') return true;
      if (message.type === 'inc.channel.open.result') {
        opened = message.channelId;
        return !!opened;
      }
      if (id !== target || message.channelId !== opened || message.sender !== sender ||
        message.payload !== payload || message.type !== 'inc.channel.event') throw Error('Wrong handoff');
      deliveries++;
      return true;
    },
  };
  return {
    hooks,
    channel: () => opened,
    watch(id, endpoint) { target = id; sender = endpoint; },
    expect(value) { payload = value; },
    total: () => deliveries,
  };
}

// A single known destination isolates the cost of the same four arguments
// coming back through wasm-bindgen. Neither fixed callback routes a message.
function fixedReply(mode, host, target, sender) {
  if (mode === 'return-wasm') return new Handoff(host, target, sender);
  return {
    emit(_key, channel, bytes) {
      if (!host.event(target, channel, sender, bytes !== undefined)) throw Error('Delivery failed');
    },
  };
}

function bindings(mode, hooks, registry, Router) {
  let bridge, transport, cached, replay;
  const authorize = () => true;
  if (mode === 'web') return { api: createIncRuntime(hooks, registry, authorize) };
  function bind(host) {
    transport = host;
    bridge = new Router(host);
    return bridge;
  }
  const api = createRouter({
    Router: bind, hooks, registry, authorize,
    prepare: mode === 'full' ? prepare : message => {
      if (!cached) return prepare(message, 256 << 20);
      return { envelope: cached.envelope, payload: message.payload, payloadBytes: cached.payloadBytes };
    },
  });
  return {
    api,
    fix(messages, target, sender) {
      cached = prepare(messages[0], 256 << 20);
      for (const packet of messages) {
        const measured = prepare(packet, 256 << 20);
        if (measured.payloadBytes !== cached.payloadBytes || measured.envelope.channelId !== cached.envelope.channelId)
          throw Error('Cached measurement would differ');
      }
      if (mode.startsWith('return-')) {
        replay = fixedReply(mode, transport, target, sender);
        bridge.emit = replay.emit.bind(replay);
      }
    },
    close() { replay?.free?.(); },
  };
}

function connect(api, rows, links) {
  function register(id) {
    rows.set(id, Object.freeze({ dTag: 'fixture', aggregateHash: 'a'.repeat(64), registeredAt: 1 }));
    api.retireEndpoint(id);
    return api.endpointId(id);
  }
  const sink = crypto.randomUUID();
  const first = register(sink);
  let device, last;
  for (let i = 0; i < links; i++) {
    device = crypto.randomUUID();
    last = register(device);
    api.handleMessage(sink, { type: 'inc.channel.open', id: 'connect', target: last });
  }
  return { sink, first, device, last };
}

function fixture({ mode, kind, links, Router }) {
  const rows = new Map(), record = recording();
  const registry = { getEntryByWindowId: id => rows.get(id), getAllEntries: () => [...rows.values()] };
  const b = bindings(mode, record.hooks, registry, Router);
  const { sink, first, device, last } = connect(b.api, rows, links);
  const messages = packets(kind, record.channel());
  const [source, target, sender] = kind === 'block' ? [device, sink, last] : [sink, device, first];
  record.watch(target, sender);
  function run(count) {
    const prior = record.total();
    const start = performance.now();
    for (let i = 0; i < count; i++) {
      const packet = messages[i & 63];
      record.expect(packet.payload);
      b.api.handleMessage(source, packet);
    }
    const us = (performance.now() - start) * 1000 / count;
    if (record.total() - prior !== count) throw Error('Incorrect number of deliveries');
    return us;
  }
  // Confirm the route before holding its control fields or receiver fixed.
  run(64);
  b.fix?.(messages, target, sender);
  return { run, close() { b.api.clear(); b.close?.(); } };
}

export async function compare({ kind, links, rounds, iterations, alternate }) {
  const list = ['web', 'return-js', 'return-wasm', 'sized', 'full'];
  const alt = alternate ? await import('./alternate.js') : undefined;
  if (alt) {
    await alt.default();
    list.push('alternate');
  }
  const cases = list.map(name => ({
    name, ...fixture({
      kind, links, mode: name === 'alternate' ? 'full' : name,
      Router: name === 'alternate' ? alt.WebRouter : WebRouter,
    }),
  }));
  const rows = [];
  try {
    for (const item of cases) item.run(12000);
    for (let trial = 1; trial <= rounds; trial++) {
      const start = Math.floor((trial - 1) / 2) % cases.length;
      const order = cases.slice(start).concat(cases.slice(0, start));
      if (trial % 2 === 0) order.reverse();
      for (const item of order) {
        rows.push({ trial, kind, links, mode: item.name, iterations, us: item.run(iterations) });
      }
    }
  } finally {
    for (const item of cases) item.close();
  }
  return rows;
}
