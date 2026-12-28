import { requireSynchronous } from '@sandwichfarm/flow/session';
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

/** The loss of one source can release dependent pulls and even close other
 * routes. Freeze every old channel and prepare healthy queues before either. */
function prepareRoutes(routes: DeviceRoute[]) {
  const opted = new Set<DeviceRoute>();
  for (const route of routes) {
    if (route.disposed) continue;
    route.reconnecting = true;
    route.buffer.length = 0;
  }
  for (const route of routes) {
    if (route.disposed || !route.reconnectingCallback || !route.reconnectedCallback) continue;
    try {
      requireSynchronous(route.prepareReconnect?.());
      opted.add(route);
    } catch (error) { console.error('[wubl] reconnect preparation failed', error); }
  }
  return opted;
}

export function recoverRoutes(reason: string, recovery: Recovery): void {
  const keys = [...recovery.normalKeys];
  const opted = prepareRoutes(recovery.routes);
  for (const route of opted) {
    if (route.disposed) continue;
    try { route.reconnectingCallback!(reason, abandoned(route.channelId, keys)); }
    catch (error) {
      opted.delete(route);
      console.error('[wubl] reconnect-start callback failed', error);
    }
  }
  recovery.finishWork();
  for (const route of recovery.routes) {
    if (route.disposed) continue;
    // Account for abandoned pulls before retiring an ambiguous owner. Its
    // temporary queue is cancelled at close, never replayed to a processor.
    if (!opted.has(route) || route.ambiguousRecovery) { recovery.dispose(route, reason); continue; }
    route.reconnectTimer = setTimeout(() => recovery.dispose(route, 'sink worker recovery timed out'), 2000);
    try { recovery.reopen(route.channelId); }
    catch (error) {
      const detail = error instanceof Error ? error.message : String(error ?? 'device flow unavailable');
      recovery.dispose(route, 'sink worker recovery failed: ' + detail);
    }
  }
}

/** Accept a replacement only for the same open frame and its retired route. */
export function restoreRoute(routes: Map<string, DeviceRoute>, windowId: string, previous: string, channel: string) {
  const route = routes.get(previous);
  if (!route?.reconnecting || route.ambiguousRecovery || route.disposed || route.windowId !== windowId) return false;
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
