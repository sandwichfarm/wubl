import type { RecoveringRoute } from './sink-reconnect.ts';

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
  /** Called after the new INC channel is open; the device may still be handshaking. */
  onReconnected?(cb: () => void): void;
  close(): void;
}

export interface DeviceRoute<Sink> extends RecoveringRoute<Sink> {
  message?: (payload: unknown) => void;
  buffer: unknown[];
  frame: HTMLIFrameElement;
  unobserve: () => void;
}

export function createDeviceHandle<Sink>(options: {
  instanceId: string;
  hash: string;
  route: DeviceRoute<Sink>;
  send: (route: DeviceRoute<Sink>, payload: unknown, handOffInput: boolean) => void;
  close: (route: DeviceRoute<Sink>) => void;
}): DeviceHandle {
  const { instanceId, hash, route } = options;
  return {
    instanceId,
    frame: route.frame,
    hash,
    send: (payload, handOffInput = false) => options.send(route, payload, handOffInput),
    onMessage: cb => {
      route.message = cb;
      for (const payload of route.buffer.splice(0)) cb(payload);
    },
    onClosed: cb => { route.closed = cb; },
    onReconnecting: cb => { route.reconnectingCallback = cb; },
    onReconnected: cb => { route.reconnectedCallback = cb; },
    close: () => options.close(route),
  };
}
