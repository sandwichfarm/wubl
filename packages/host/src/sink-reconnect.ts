import type { DeviceRoute } from './device-handle.ts';

interface Recovery {
  routes: DeviceRoute[];
  normalKeys: Iterable<string>;
  finishWork(): void;
  reopen(channel: string): void;
  dispose(route: DeviceRoute, reason: string): void;
}

function abandoned(channel: string, keys: readonly string[]): number[] {
  const prefix = channel + ':';
  return keys.filter(key => key.startsWith(prefix)).map(key => Number(key.slice(prefix.length))).sort((a, b) => a - b);
}

/** Freeze the routes and tell the studio what was outstanding before settling any chain callbacks. */
export function recoverRoutes(reason: string, recovery: Recovery): void {
  const keys = [...recovery.normalKeys];
  const opted = new Set<DeviceRoute>();
  for (const route of recovery.routes) {
    if (route.disposed) continue;
    route.reconnecting = true;
    route.buffer.length = 0;
    if (!route.reconnectingCallback || !route.reconnectedCallback) continue;
    try {
      route.reconnectingCallback(reason, abandoned(route.channelId, keys));
      opted.add(route);
    } catch (error) { console.error('[wubl] reconnect-start callback failed', error); }
  }
  recovery.finishWork();
  for (const route of recovery.routes) {
    if (route.disposed) continue;
    if (!opted.has(route)) { recovery.dispose(route, reason); continue; }
    route.reconnectTimer = setTimeout(() => recovery.dispose(route, 'sink worker recovery timed out'), 2000);
    try { recovery.reopen(route.channelId); }
    catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      recovery.dispose(route, 'sink worker recovery failed: ' + detail);
    }
  }
}

/** Accept a replacement only for the same open frame and its retired route. */
export function restoreRoute(routes: Map<string, DeviceRoute>, windowId: string, previous: string, channel: string) {
  const route = routes.get(previous);
  if (!route?.reconnecting || route.disposed || route.windowId !== windowId) return false;
  clearTimeout(route.reconnectTimer);
  routes.delete(previous);
  route.channelId = channel;
  route.queuedRenders = 0;
  route.reconnecting = false;
  routes.set(channel, route);
  try { route.reconnectedCallback?.(); }
  catch (error) { console.error('[wubl] reconnect callback failed', error); }
  return true;
}
