import type { Presentation } from './device-registration.ts';
import type { DeviceSamples } from './device-samples.ts';

export interface DeviceHandle {
  readonly instanceId: string;
  /** A verified signed identifier may be empty. It is never taken from the guest. */
  readonly dTag?: string;
  readonly frame?: HTMLIFrameElement;
  readonly surface?: HTMLElement;
  readonly protocol?: 'napplet' | 'flow';
  readonly projection?: 'iframe' | 'wasm';
  /** sha256 of the mounted artifact (hex). */
  readonly hash: string;
  /** Set handOffInput only after the last reader of a render's effect input. */
  send(payload: unknown, handOffInput?: boolean): void;
  onMessage(cb: (payload: unknown) => void): void;
  onClosed(cb: (reason: string) => void): void;
  /** Installed together to opt in to same-frame route recovery after sink failure. */
  onReconnecting?(cb: (reason: string, pendingRenders: readonly number[]) => void): void;
  /** Called after the replacement flow is open. The device may still be handshaking. */
  onReconnected?(cb: () => void): void;
  close(): void;
}

export interface DeviceRoute {
  readonly windowId: string;
  readonly identity: Readonly<Pick<Presentation, 'protocol' | 'projection'> & { hash: string; dTag?: string }>;
  readonly presentation: Presentation;
  uploads?: DeviceSamples;
  channelId: string;
  queuedRenders: number;
  reconnecting: boolean;
  disposed: boolean;
  reconnectTimer?: ReturnType<typeof setTimeout>;
  reconnectingCallback?: (reason: string, pendingRenders: readonly number[]) => void;
  reconnectedCallback?: () => void;
  closed?: (reason: string) => void;
  closeReason?: string;
  message?: (payload: unknown) => void;
  buffer: unknown[];
}

export function createDeviceHandle(options: {
  instanceId: string;
  route: DeviceRoute;
  send: (route: DeviceRoute, payload: unknown, handOffInput: boolean) => void;
  close: (route: DeviceRoute) => void;
}): DeviceHandle {
  const { instanceId, route } = options;
  return {
    instanceId,
    frame: route.presentation.frame,
    get surface() { return route.presentation.surface; },
    ...route.identity,
    send: (payload, handOffInput = false) => options.send(route, payload, handOffInput),
    onMessage: cb => {
      route.message = cb;
      for (const payload of route.buffer.splice(0)) {
        if (route.disposed || route.reconnecting) break;
        cb(payload);
      }
    },
    onClosed: cb => {
      route.closed = cb;
      if (route.closeReason !== undefined) cb(route.closeReason);
    },
    onReconnecting: cb => { route.reconnectingCallback = cb; },
    onReconnected: cb => { route.reconnectedCallback = cb; },
    close: () => options.close(route),
  };
}
