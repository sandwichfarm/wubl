/** Only historical Web publications are registered with the compatibility shell. */
import type { createShellBridge } from '@kehto/shell';
import type { DeviceFlows } from './device-flow.ts';

export type ShellBridge = ReturnType<typeof createShellBridge>;

export function attachControl(bridge: ShellBridge, name: string) {
  const { port1, port2 } = new MessageChannel();
  try {
    bridge.attachMediaPort('runtime', name, port2);
    return port1;
  } catch (e) {
    port1.close();
    port2.close();
    throw e;
  }
}

/** No signer, network, relay or general purpose service is granted to a device. */
export function nullAdapter(flows: DeviceFlows, ownsService: () => boolean) {
  return {
    services: { flow: flows.service },
    capabilities: { resolveEnvironment: () => ({ domains: ['flow'], services: [] }) },
    onNappletBound: (...args: Parameters<DeviceFlows['bound']>) => { if (ownsService()) flows.bound(...args); },
    relayPool: { getRelayPool: () => null, trackSubscription() {}, untrackSubscription() {}, openScopedRelay() {}, closeScopedRelay() {}, publishToScopedRelay: () => false, selectRelayTier: () => [] },
    relayConfig: { addRelay() {}, removeRelay() {}, getRelayConfig: () => ({ discovery: [], super: [], outbox: [] }), getNip66Suggestions: () => [] },
    windowManager: { createWindow: () => null },
    auth: { getUserPubkey: () => null, getSigner: () => null },
    config: { getNappUpdateBehavior: () => 'banner' as const },
    hotkey: { executeHotkeyFromForward() {} },
    hotkeys: { executeHotkeyFromForward() {} },
    workerRelay: { getWorkerRelay: () => null },
    crypto: { verifyEvent: async () => false },
    dm: { sendDm: async () => ({ success: false, error: 'not available in wubl' }) },
    onNappletRevoked: (info: unknown) => console.warn('[wubl] device revoked', info),
    filterNappletMessage: () => 'dispatch' as const,
  };
}
