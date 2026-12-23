// Benchmark-only instrumentation. The same parent dispatcher still authenticates
// the source. Stop each timer before work in the receiving frame can run.
function stats() {
  return { messages: 0, deliveries: 0, totalMs: 0, sendMs: 0, prepareMs: 0 };
}

export function meter(factory) {
  return (hooks, registry, authorize) => {
    let timing, current;
    globalThis.__wublRouterMeter = {
      begin() { timing = { render: stats(), block: stats(), other: stats() }; },
      finish() {
        const sample = timing;
        timing = undefined;
        return sample;
      },
    };
    const counted = Object.create(hooks, {
      sendToNapplet: { value(id, message) {
        if (!current) return hooks.sendToNapplet(id, message);
        const start = performance.now();
        try { return hooks.sendToNapplet(id, message); }
        finally {
          current.sendMs += performance.now() - start;
          current.deliveries++;
        }
      } },
    });
    function timePreparation(prepare) {
      return (message, max) => {
        if (!current) return prepare(message, max);
        const start = performance.now();
        try { return prepare(message, max); }
        finally { current.prepareMs += performance.now() - start; }
      };
    }
    const api = factory(counted, registry, authorize, timePreparation);
    const handle = api.handleMessage.bind(api);
    api.handleMessage = (id, message) => {
      if (!timing || message.type !== 'inc.channel.emit') return handle(id, message);
      const kind = message.payload?.type;
      const previous = current;
      current = kind === 'render' || kind === 'block' ? timing[kind] : timing.other;
      const start = performance.now();
      try { return handle(id, message); }
      finally {
        current.totalMs += performance.now() - start;
        current.messages++;
        current = previous;
      }
    };
    return api;
  };
}
