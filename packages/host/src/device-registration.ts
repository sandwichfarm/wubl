import type { DeviceHandle, DeviceRoute } from './device-handle.ts';
import type { DeviceNotice, DeviceTransport } from './device-flow.ts';
import { restoreRoute } from './sink-reconnect.ts';
import { sha256Hex } from './artifact-digest.ts';
import type { LegacyIdentity } from './legacy-publication.ts';

export { sha256Hex };

export interface DeviceMountOptions extends LegacyIdentity {
  title: string;
  /** A verified selector, or the explicit binding chosen when authoring locally. */
  protocol?: 'napplet' | 'flow';
  hash?: string;
  /** Independent, application-owned build pin. Never copy a manifest field here. */
  applicationPin?: string;
  /** Original source with a host-issued permit. A digest alone cannot select an archive profile. */
  archiveSource?: object;
  /** Chosen by the scheduler before launch, independently checked against the build registry. */
  placement?: 'frame' | 'worker';
  /** Historical bundled Torus used browser permissions directly. Playback only. */
  legacyInteractivePin?: string;
  rate?: number;
  timeoutMs?: number;
  /** Cancels admission up to the processor introduction. Close the handle after that. */
  signal?: AbortSignal;
  interactive?: boolean;
  callerTimed?: boolean;
}

export interface Presentation {
  readonly protocol: 'napplet' | 'flow';
  readonly projection: 'iframe' | 'wasm';
  readonly processingWorkerHash?: string;
  /** Strict Work display credit stays with the synchronous page observer. */
  readonly page?: DeviceTransport;
  readonly frame?: HTMLIFrameElement;
  readonly surface?: HTMLElement;
  present?(payload: unknown): boolean;
  start(): void;
  dispose(pending?: boolean): void;
}

export interface Pending {
  resolve(channel: string): boolean;
  reject(error: Error): void;
}

type Introduction = Extract<DeviceNotice, { t: 'opened' | 'refused' }>;

/** Resolve and recover only the exact pending registration. Report-bearing
 * processors must be excluded from a sink chain before a caller sees a handle. */
export function settleRegistration(notice: Introduction, options: {
  pending: Map<string, Pending>;
  routes: Map<string, DeviceRoute>;
  owner: DeviceTransport;
  close(route: DeviceRoute, reason: string): void;
}) {
  const { pending, routes, owner, close } = options;
  const { previous, windowId } = notice;
  if (notice.t === 'opened') {
    const { channel, reports } = notice;
    const accepted = previous ? restoreRoute(routes, windowId, previous, channel)
      : pending.get(windowId)?.resolve(channel);
    if (!accepted) return owner.close(channel);
    const current = routes.get(channel);
    if (current && reports !== undefined) current.reports = reports;
    return;
  }
  const reason = notice.reason || 'device flow unavailable';
  if (!previous) return pending.get(windowId)?.reject(new Error(reason));
  const route = routes.get(previous);
  if (route?.windowId === windowId) close(route, 'sink worker recovery failed: ' + reason);
}

export interface PresentationEvents {
  readonly signal: AbortSignal;
  send(value: unknown): void;
  report(value: unknown): void;
  revoked(reason: string): void;
}

interface Registration {
  windowId: string;
  options: DeviceMountOptions;
  hash: string;
  pending: Map<string, Pending>;
  prepare(events: PresentationEvents): Presentation | Promise<Presentation>;
  install(route: DeviceRoute): DeviceHandle;
  report(route: DeviceRoute, value: unknown): void;
  close(route: DeviceRoute, reason: string): void;
}

export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function assertBinding(source: string | Uint8Array, options: DeviceMountOptions) {
  const { protocol = 'napplet', hash, applicationPin, placement } = options;
  if (protocol !== 'napplet' && protocol !== 'flow') throw new Error('unsupported device protocol');
  if (options.archiveSource !== undefined && typeof source !== 'string') throw new Error('archive frame required');
  if (protocol === 'flow' && !hash) throw new Error('FLOW requires a pinned device digest');
  if (protocol === 'napplet' && (typeof source !== 'string' || applicationPin !== undefined))
    throw new Error('invalid historical device binding');
  if (applicationPin !== undefined && (applicationPin !== hash || options.dTag !== undefined))
    throw new Error('device pin mismatch');
  if (placement !== undefined && (protocol !== 'flow' || typeof source !== 'string'
      || (placement !== 'frame' && placement !== 'worker'))) throw new Error('invalid processor placement');
}

export async function checkLegacyInteraction(source: string | Uint8Array, options: DeviceMountOptions) {
  const { legacyInteractivePin, protocol, hash, interactive } = options;
  if (protocol !== 'napplet' || interactive !== true || typeof source !== 'string' || options.dTag !== undefined
    || hash !== legacyInteractivePin || await sha256Hex(source) !== legacyInteractivePin)
    throw new Error('invalid historical interaction pin');
}

/** Arm the deadline before allocating a guest. Disposal may race a digest or worker startup. */
export function registerDevice(request: Registration): Promise<DeviceHandle> {
  const { options, windowId, pending } = request;
  return new Promise<DeviceHandle>((resolve, reject) => {
    let presentation: Presentation | undefined, route: DeviceRoute | undefined, handle: DeviceHandle | undefined;
    const controller = new AbortController();
    const finish = () => {
      clearTimeout(timer);
      pending.delete(windowId);
      options.signal?.removeEventListener('abort', abort);
    };
    const fail = (error: Error) => {
      if (!pending.has(windowId)) return;
      finish();
      reject(error);
      controller.abort();
      try { presentation?.dispose(true); }
      catch (cleanup) { console.warn('Device cleanup failed after admission error', cleanup); }
    };
    const abort = () => fail(new DOMException('Device launch aborted', 'AbortError'));
    const expire = () => fail(new Error(options.title + ': device did not start'));
    const limit = Math.min(8000, options.timeoutMs ?? 8000);
    const deadline = performance.now() + limit;
    const timer = setTimeout(expire, limit);
    pending.set(windowId, { reject: fail, resolve: channelId => {
      if (!presentation) return false;
      if (performance.now() >= deadline) { expire(); return false; }
      finish();
      const { protocol, projection, processingWorkerHash } = presentation;
      const identity = Object.freeze({ protocol, projection, processingWorkerHash, hash: request.hash, dTag: options.dTag });
      route = { windowId, identity, presentation, channelId, queuedRenders: 0, buffer: [], reconnecting: false, disposed: false };
      handle = request.install(route);
      if (route.disposed) reject(new Error(route.closeReason));
      else resolve(handle);
      return true;
    } });
    if (options.signal?.aborted) return abort();
    options.signal?.addEventListener('abort', abort, { once: true });
    const start = (guest: Presentation) => {
      if (!pending.has(windowId)) return guest.dispose();
      presentation = guest;
      guest.start();
    };
    const failed = (error: unknown) => fail(new Error(message(error)));
    const revoked = (reason: string) => {
      if (route) request.close(route, reason);
      else fail(new Error(reason));
    };
    try {
      const guest = request.prepare({
        signal: controller.signal,
        send: value => {
          if (!handle || route?.disposed || route?.reconnecting) return;
          try { handle.send(value); } catch (error) { revoked(message(error)); }
        },
        report: value => { if (route) request.report(route, value); },
        revoked,
      });
      if ('then' in guest) void guest.then(start).catch(failed);
      else start(guest);
    } catch (error) { failed(error); }
  });
}
