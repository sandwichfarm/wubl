import type { DeviceHandle, DeviceRoute } from './device-handle.ts';

export interface DeviceMountOptions {
  title: string;
  /** A verified selector, or the explicit binding chosen when authoring locally. */
  protocol?: 'napplet' | 'flow';
  hash?: string;
  /** Independent, application-owned build pin. Never copy a manifest field here. */
  applicationPin?: string;
  /** Historical bundled Torus used browser permissions directly. Playback only. */
  legacyInteractivePin?: string;
  rate?: number;
  dTag?: string;
  timeoutMs?: number;
  /** Cancels admission up to the processor introduction. Close the handle after that. */
  signal?: AbortSignal;
  interactive?: boolean;
  callerTimed?: boolean;
}

export interface Presentation {
  readonly protocol: 'napplet' | 'flow';
  readonly projection: 'iframe' | 'wasm';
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

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function checkLegacyInteraction(source: string | Uint8Array, options: DeviceMountOptions) {
  const { legacyInteractivePin, protocol, hash, interactive } = options;
  if (protocol !== 'napplet' || interactive !== true || typeof source !== 'string'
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
      presentation?.dispose(true);
    };
    const abort = () => fail(new DOMException('Device launch aborted', 'AbortError'));
    const timer = setTimeout(() => fail(new Error(options.title + ': device did not start')), options.timeoutMs ?? 8000);
    pending.set(windowId, { reject: fail, resolve: channelId => {
      if (!presentation) return false;
      finish();
      const { protocol, projection } = presentation;
      const identity = Object.freeze({ protocol, projection, hash: request.hash, dTag: options.dTag });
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
