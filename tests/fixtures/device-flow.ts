import { vi } from 'vitest';

function callbacks<T>() {
  const handlers = new Set<(value: T) => void>();
  return {
    subscribe: vi.fn((listener: (value: T) => void) => {
      handlers.add(listener);
      return () => { handlers.delete(listener); };
    }),
    deliver(value: T) { for (const listener of handlers) listener(value); },
  };
}

type Options = { readonly transfer?: readonly ArrayBuffer[] };
type Reason = 'closed' | 'revoked' | 'overloaded' | 'invalid' | 'failed';

// Snapshot with the same synchronous transfer semantics as MessagePort.postMessage.
function endpoint<T>(flowId: string) {
  const replies: unknown[] = [];
  const signals = callbacks<T>();
  const pulls = callbacks<{ id: string; start: number; length: number; payload: T }>();
  const cancellations = callbacks<{ pullId: string; reason: 'expired' | 'cancelled' }>();
  const terminal = callbacks<Reason>();
  let closed: Reason | undefined;
  function collect(payload: unknown, options?: Options) {
    if (closed) return false;
    replies.push(structuredClone(payload, { transfer: [...options?.transfer ?? []] }));
    return true;
  }
  function finish(reason: Reason) {
    if (closed) return false;
    closed = reason;
    terminal.deliver(reason);
    return true;
  }
  const handle = {
    flowId, format: 'wubl.device', ticksPerSecond: 48000, capacity: 256,
    signal: vi.fn(collect),
    reply: vi.fn((_id: string, value: unknown, options?: Options) => collect(value, options)),
    fail: vi.fn((_id: string, _message: string) => !closed),
    close: vi.fn(() => finish('closed')),
    onPull: pulls.subscribe, onSignal: signals.subscribe, onCancel: cancellations.subscribe,
    onClosed(listener: (reason: Reason) => void) {
      if (closed) listener(closed);
      return terminal.subscribe(listener);
    },
  };
  return {
    handle, replies, send: signals.deliver, pull: pulls.deliver, disconnect: () => finish('revoked'),
    cancel(pullId: string) { cancellations.deliver({ pullId, reason: 'expired' }); },
  };
}

/** A local host for tests. The injected API contains only onOpened. */
export function deviceFlow<T>() {
  const opened = callbacks<ReturnType<typeof endpoint<T>>['handle']>();
  const api = { onOpened: opened.subscribe };
  vi.stubGlobal('napplet', { flow: api });
  return {
    api,
    connect(id: string, overrides: Partial<{ format: string; ticksPerSecond: number; capacity: number }> = {}) {
      const session = endpoint<T>(id);
      Object.assign(session.handle, overrides);
      opened.deliver(session.handle);
      return session;
    },
  };
}
