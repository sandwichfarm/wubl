// The baseline runtime invokes this factory after source admission. Its own
// ACL, permission budgets, port binding, init and non-INC dispatch stay intact.
const LIMIT = 256 << 20;

function prepareRequest(prepare, message) {
  try {
    return prepare(message, LIMIT);
  } catch (error) {
    // Invalid topic values are rejected. Failed channel handoffs must still
    // reach the router so each affected channel gets its terminal reason.
    const type = message?.type;
    if (type !== 'inc.channel.emit' && type !== 'inc.channel.broadcast') throw error;
    // Validate the control fields independently. A malformed channelId
    // must never smuggle a browser value into the control serializer.
    const control = type === 'inc.channel.emit' ? { type, channelId: message.channelId } : { type };
    const { envelope } = prepare(control, LIMIT);
    return { envelope, payload: null, payloadBytes: LIMIT + 1 };
  }
}

function makeTransport({ hooks, registry, authorize }, bindings) {
  let current;
  const live = window => {
    const source = bindings.get(window);
    return source && registry.getEntryByWindowId(window) === source.entry ? source : undefined;
  };
  function deliver(window, output, attach) {
    if (!live(window)) return false;
    if (attach) output.payload = current.payload;
    try {
      return hooks.sendToNapplet(window, output) !== false;
    } catch {
      return false;
    }
  }
  return {
    live,
    run(operation) {
      if (current) throw Error('Overlapping INC dispatch');
      current = operation;
      try {
        const { router, source, envelope, payload, payloadBytes } = current;
        const bytes = payload === undefined ? undefined : payloadBytes;
        if (envelope.type === 'inc.channel.emit' && typeof envelope.channelId === 'string') {
          router.emit(source.key, envelope.channelId, bytes);
        } else {
          router.route(source.key, JSON.stringify(envelope), bytes);
        }
      } finally {
        current = undefined;
      }
    },
    eligible(window, capability) {
      const bound = live(window);
      if (!bound) return false;
      // The Web dispatcher already charged and authorized the sender. The
      // second check for a self-open is the open-time recipient check.
      if (current.senderPending && current.source === bound) {
        current.senderPending = false;
        return true;
      }
      return capability === 'relay:read' && authorize(window, current.message);
    },
    control(window, json, attach) {
      return deliver(window, JSON.parse(json), attach);
    },
    event(window, channelId, sender, attach) {
      return deliver(window, { type: 'inc.channel.event', channelId, sender }, attach);
    },
    deliver,
  };
}

export function createRouter(options) {
  const { Router, registry, prepare } = options;
  const bindings = new Map();
  const host = makeTransport(options, bindings);
  const router = new Router(host);
  let cleared = false;

  function retireEndpoint(window) {
    if (cleared) return;
    const previous = bindings.get(window);
    if (previous) {
      bindings.delete(window);
      router.retire(previous.key);
    }
    // Both registration (including replacement) and unregistration call
    // this hook after changing the frozen SessionEntry in the Web registry.
    const entry = registry.getEntryByWindowId(window);
    if (!entry) return;
    const key = router.register(window, entry.dTag, entry.aggregateHash, entry.registeredAt);
    if (!key) throw Error('INC registration failed');
    bindings.set(window, { key, entry });
  }

  return {
    handleMessage(window, message) {
      const source = host.live(window);
      if (!source) return;
      const request = prepareRequest(prepare, message);
      host.run({ router, source, message, senderPending: true, ...request });
    },
    endpointId(window) {
      const source = host.live(window);
      return source && router.endpoint(source.key);
    },
    destroyWindow(window) {
      const source = host.live(window);
      if (source) router.destroy(source.key);
    },
    revokeWindow(window) {
      const source = host.live(window);
      if (source) router.revoke(source.key);
    },
    retireEndpoint,
    clear() {
      if (cleared) return;
      cleared = true;
      bindings.clear();
      router.free();
    },
  };
}
