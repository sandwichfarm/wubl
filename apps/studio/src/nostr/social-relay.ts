/** A cold RelayIO over a private MessagePort. Web sessions never open this port. */
import { applesauce, type Filter, type NostrEvent, type RelayIO } from '@wubl/nostr';
import { Observable, Subject, TimeoutError, map, mergeMap, takeUntil, timeout, type ObservableInput, type Subscriber } from 'rxjs';

type Method =
  | { op: 'read'; filters: Filter[]; live: boolean }
  | { op: 'count'; filters: Filter[] }
  | { op: 'publish'; event: NostrEvent };
type Request = { subscriber: Subscriber<unknown>; single: boolean };

function count(value: unknown) {
  if (!value || typeof value !== 'object' || !('count' in value) || typeof value.count !== 'number'
    || !Number.isSafeInteger(value.count) || value.count < 0
    || !('approximate' in value) || typeof value.approximate !== 'boolean') throw new Error('Invalid COUNT');
  return { count: value.count, approximate: value.approximate };
}

function ack(value: unknown) {
  if (!value || typeof value !== 'object' || !('ok' in value) || typeof value.ok !== 'boolean'
    || !('message' in value) || typeof value.message !== 'string') throw new Error('Invalid acknowledgement');
  return { ok: value.ok, message: value.message };
}

function receive(pending: Map<number, Request>, frame: unknown) {
  if (!frame || typeof frame !== 'object' || !('id' in frame) || typeof frame.id !== 'number'
    || !Number.isSafeInteger(frame.id)) throw new Error('Invalid relay response');
  const request = pending.get(frame.id);
  if (!request) return; // A cancelled or already completed request.
  const { subscriber, single } = request;
  if ('value' in frame) {
    if (single) pending.delete(frame.id);
    subscriber.next(frame.value);
    if (single) subscriber.complete();
    return;
  }
  pending.delete(frame.id);
  const status = 'status' in frame && frame.status;
  if (status === 'done') subscriber.complete();
  else subscriber.error(status === 'timeout' ? new TimeoutError() : new Error('Relay operation failed'));
}

// A one-use native grant binds the address in the trusted host. A browser route
// starts the original Applesauce operation before any native request is made.
function routing(port: MessagePort, makeBrowser: () => RelayIO) {
  const plans = new Map<number, Subscriber<number>>();
  const ended = new Subject<never>();
  let latest = 0, browser: RelayIO | undefined;
  const plan = (url: string) => new Observable<number>(subscriber => {
    const ticket = ++latest;
    plans.set(ticket, subscriber);
    subscriber.add(() => {
      if (plans.delete(ticket)) port.postMessage({ op: 'forget', ticket });
    });
    port.postMessage({ op: 'plan', ticket, url });
  });
  function resolve(data: unknown) {
    if (!data || typeof data !== 'object' || !('ticket' in data) || typeof data.ticket !== 'number'
      || !('route' in data)) throw new Error('Invalid relay route');
    const subscriber = plans.get(data.ticket);
    if (!subscriber) return;
    plans.delete(data.ticket);
    if (data.route !== 'native' && data.route !== 'browser') return subscriber.error(new Error('Relay route unavailable'));
    subscriber.next(data.route === 'native' ? data.ticket : 0);
    subscriber.complete();
  }
  function choose<T>(url: string, ms: number, native: (ticket: number) => Observable<T>, proxied: (io: RelayIO) => ObservableInput<T>) {
    return plan(url).pipe(
      timeout({ first: ms }),
      mergeMap(ticket => ticket ? native(ticket) : proxied(browser ??= makeBrowser())),
      takeUntil(ended),
    );
  }
  const close = () => {
    plans.clear();
    ended.error(new Error('The relay session is closed'));
    browser?.close?.();
  };
  return { choose, resolve, close };
}

export function relayIO(port: MessagePort, makeBrowser: () => RelayIO = applesauce): RelayIO {
  const routes = routing(port, makeBrowser);
  const pending = new Map<number, Request>();
  let seq = 0, closed = false, carry = '';
  const close = () => {
    if (closed) return;
    closed = true;
    port.close();
    routes.close();
    pending.clear();
  };
  port.onmessageerror = close;
  port.addEventListener('close', close);
  port.onmessage = ({ data }) => {
    if (closed) return;
    try {
      if (typeof data !== 'string') return routes.resolve(data);
      const lines = (carry + data).split('\n');
      carry = lines.pop()!;
      if (carry.length > 65536 + 64) return close();
      for (const line of lines) receive(pending, JSON.parse(line));
      // Acknowledge the whole pipe chunk after draining it. This bounds the host queue.
      port.postMessage(null);
    } catch { close(); }
  };
  const send = (ticket: number, timeout: number, method: Method) => new Observable<unknown>(subscriber => {
    const id = ++seq;
    try { port.postMessage({ op: 'start', ticket, id, timeout, method }); }
    catch (error) {
      // A structured-clone error leaves the one-use grant unconsumed.
      port.postMessage({ op: 'forget', ticket });
      throw error;
    }
    pending.set(id, { subscriber, single: method.op !== 'read' });
    return () => {
      if (pending.delete(id) && !closed) port.postMessage({ op: 'cancel', id });
    };
  });
  return {
    read: (url, filters, live, ms) => routes.choose(url, ms,
      ticket => send(ticket, ms, { op: 'read', filters, live }), io => io.read(url, filters, live, ms)),
    count: (url, filters, ms) => routes.choose(url, ms,
      ticket => send(ticket, ms, { op: 'count', filters }).pipe(map(count)), io => io.count!(url, filters, ms)),
    publish: (url, signed, timeout) => {
      const { id, pubkey, created_at, kind, tags, content, sig } = signed;
      const event = { id, pubkey, created_at, kind, tags, content, sig };
      return routes.choose(url, timeout,
        ticket => send(ticket, timeout, { op: 'publish', event }).pipe(map(ack)), io => io.publish(url, event, timeout));
    },
    close,
  };
}
