/** The optional worker runtime receives private control ports only. */
import type { createShellBridge } from '@kehto/shell';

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
export function nullAdapter() {
  return {
    capabilities: { resolveEnvironment: () => ({ domains: [], services: [] }) },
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
  };
}
