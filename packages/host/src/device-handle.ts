import type { DeviceMountFrame } from './sink-frame.ts';

export interface DeviceHandle {
  readonly instanceId: string;
  readonly frame: HTMLIFrameElement;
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

export interface DeviceRoute extends DeviceMountFrame {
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
  hash: string;
  route: DeviceRoute;
  send: (route: DeviceRoute, payload: unknown, handOffInput: boolean) => void;
  close: (route: DeviceRoute) => void;
}): DeviceHandle {
  const { instanceId, hash, route } = options;
  return {
    instanceId,
    frame: route.frame,
    hash,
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
