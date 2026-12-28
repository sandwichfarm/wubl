import { requireSynchronous } from '@sandwichfarm/flow/session';
import type { Presentation } from './device-registration.ts';
import type { DeviceSamples } from './device-samples.ts';
import { commandType, record, stableEnvelope } from './device-payload.ts';
import { message } from './device-registration.ts';
import type { DeviceNotice } from './device-flow.ts';

type Listener = (payload: unknown, checked?: Float32Array) => unknown;
type Preflight = (t0: number, frames: number) => boolean;
type Checked = { handle: DeviceHandle; receive: Listener; preflight?: Preflight };
const listeners = new WeakMap<(payload: unknown) => void, Checked>();

/** Only this package can deliver the checked second argument. A mock handle,
 * an older peer and a buffered callback have no authority over this shortcut.
 * Preflight checks the live job before effects. Returning false vetoes display. */
export function listenDevice(handle: DeviceHandle, receive: Listener, preflight?: Preflight) {
  const listener = (payload: unknown) => receive(payload);
  listeners.set(listener, { handle, receive, preflight });
  handle.onMessage(listener);
}

export interface DeviceHandle {
  readonly instanceId: string;
  /** A verified signed identifier may be empty. It is never taken from the guest. */
  readonly dTag?: string;
  readonly frame?: HTMLIFrameElement;
  readonly surface?: HTMLElement;
  readonly protocol?: 'napplet' | 'flow';
  readonly projection?: 'iframe' | 'wasm';
  /** Currently running reviewed processor build, when separately authorized. */
  readonly processingWorkerHash?: string;
  /** sha256 of the mounted artifact (hex). */
  readonly hash: string;
  /** Set handOffInput only after the last reader of a render's effect input. */
  send(payload: unknown, handOffInput?: boolean): void;
  onMessage(cb: (payload: unknown) => void): void;
  onClosed(cb: (reason: string) => void): void;
  /** Host callbacks only. Prepare the replacement queue synchronously, without
   * closing or posting. All queues install before abandoned work is reported. */
  onReconnecting?(cb: (reason: string, pendingRenders: readonly number[]) => void, prepare?: () => void): void;
  /** Called after the replacement flow is open. The device may still be handshaking. */
  onReconnected?(cb: () => void): void;
  close(): void;
}

export interface DeviceRoute {
  readonly windowId: string;
  readonly identity: Readonly<Pick<Presentation, 'protocol' | 'projection' | 'processingWorkerHash'> & { hash: string; dTag?: string }>;
  readonly presentation: Presentation;
  uploads?: DeviceSamples;
  channelId: string;
  queuedRenders: number;
  /** A duplicate pull made its channel/timestamp receipt ambiguous, even after drain. */
  ambiguousRecovery?: true;
  reconnecting: boolean;
  disposed: boolean;
  reconnectTimer?: ReturnType<typeof setTimeout>;
  prepareReconnect?: () => void;
  reconnectingCallback?: (reason: string, pendingRenders: readonly number[]) => void;
  reconnectedCallback?: () => void;
  closed?: (reason: string) => void;
  closeReason?: string;
  message?: (payload: unknown) => unknown;
  checked?: Checked;
  reports?: boolean;
  configuration?: number;
  /** Only the acknowledgement of the current configuration may leave the inbox. */
  ready?: Record<string, unknown>;
  buffer: unknown[];
}

type Delivery = Extract<DeviceNotice, { t: 'block' | 'message' }>;
type Completion = Extract<Delivery, { t: 'block' }>;

/** Recheck after each callback. An edit, cancellation, recovery or revocation
 * can invalidate the remainder of an otherwise valid completion. */
export function createDelivery(epoch: () => number, close: (route: DeviceRoute, reason: string) => void) {
  function current(route: DeviceRoute, event: Delivery) {
    return !route.disposed && !route.reconnecting && route.channelId === event.channel
      && (event.t !== 'block' || route.configuration === event.configuration &&
        (event.offlineEpoch === undefined || event.offlineEpoch === epoch()));
  }
  function emit(route: DeviceRoute, payload: unknown) {
    if (route.message) route.message(payload);
    else if (route.buffer.length < 256) route.buffer.push(payload);
    else close(route, 'device inbox overflow');
  }
  function admitted(route: DeviceRoute, event: Completion, owner: DeviceRoute['message']) {
    if (owner !== route.message || !current(route, event)) return false;
    const check = route.checked?.preflight;
    if (!check) return true;
    const active = check(event.t0, event.payload.frames);
    requireSynchronous(active);
    return active === true && current(route, event) && owner === route.message;
  }
  function publish(route: DeviceRoute, event: Completion) {
    const owner = route.message;
    // Never queue a detached report or block for another epoch or listener.
    if (!owner) return false;
    if (event.reports) {
      for (const report of event.reports) {
        if (!admitted(route, event, owner)) return false;
        const observed = owner(report);
        requireSynchronous(observed);
        if (observed === false) return false;
      }
    }
    if ((event.reports || event.receipt) && !admitted(route, event, owner)) return false;
    // The exact result has never been exposed to a presentation or previous listener.
    const accepted = route.checked ? route.checked.receive(event.payload, event.payload.pcm) : owner(event.payload);
    if (event.receipt || event.reports) requireSynchronous(accepted);
    return accepted !== false && owner === route.message && current(route, event);
  }
  return (route: DeviceRoute, event: Delivery) => {
    if (!current(route, event)) return false;
    if (event.t === 'block') {
      try { return publish(route, event); }
      catch { close(route, 'callback-error'); return false; }
    }
    const value = record(event.payload);
    if (value?.type === 'block') return false; // Audio needs a private completion receipt.
    // Report delivery can revoke a route. Keep those chains on the page-directed path.
    if (value?.type === 'hello' && value.reports === true) route.reports = true;
    if (value?.type === 'ready') {
      if (!event.configuration || event.configuration !== route.configuration) return false;
      route.ready = value;
    }
    if (route.presentation.present) {
      try { if (route.presentation.present(event.payload)) return; }
      catch (error) { close(route, message(error)); return; }
    }
    emit(route, event.payload);
  };
}

export function createDeviceHandle(options: {
  instanceId: string;
  route: DeviceRoute;
  send: (route: DeviceRoute, payload: unknown, handOffInput: boolean) => void;
  close: (route: DeviceRoute) => void;
  configured: (channel: string) => void;
}): DeviceHandle {
  const { instanceId, route } = options;
  const handle: DeviceHandle = {
    instanceId,
    frame: route.presentation.frame,
    get surface() { return route.presentation.surface; },
    ...route.identity,
    send(payload, handOffInput = false) {
      if (route.disposed || route.reconnecting) throw new Error('device flow is reconnecting or closed');
      const type = commandType(payload);
      if (typeof type !== 'string') throw new TypeError('invalid device command');
      if (type === 'render' && !route.ready) throw new Error('processor not ready');
      const move = handOffInput === true && type === 'render' && stableEnvelope(payload);
      options.send(route, payload, move);
      if (type === 'configure') {
        route.ready = undefined;
        route.configuration = (route.configuration ?? 0) + 1;
        options.configured(route.channelId);
      }
    },
    onMessage: cb => {
      route.message = cb;
      const registration = listeners.get(cb);
      route.checked = registration?.handle === handle ? registration : undefined;
      for (const payload of route.buffer.splice(0)) {
        if (route.disposed || route.reconnecting || route.message !== cb) break;
        if (record(payload)?.type === 'ready' && route.ready !== payload) continue;
        cb(payload);
      }
    },
    onClosed: cb => {
      route.closed = cb;
      if (route.closeReason !== undefined) cb(route.closeReason);
    },
    onReconnecting: (cb, prepare) => {
      route.reconnectingCallback = cb;
      route.prepareReconnect = prepare;
    },
    onReconnected: cb => { route.reconnectedCallback = cb; },
    close: () => options.close(route),
  };
  return handle;
}
