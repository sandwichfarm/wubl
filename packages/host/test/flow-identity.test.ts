import { expect, it, vi } from 'vitest';
import { createRuntime, createFlowService, type FlowInboundMessage } from '@kehto/runtime';
import { WUBL_FLOW } from '@wubl/protocol';

function twoProcessors(dTag: string, send: (windowId: string, message: FlowInboundMessage) => void) {
  const flow = createFlowService();
  const persist = { persist: vi.fn(), load: () => null };
  const runtime = createRuntime({
    sendToNapplet: () => false, services: { flow }, isDomainAllowed: (_id, domain) => domain === 'flow',
    captureFlowTransport: windowId => ({
      supportsTransfer: true, isCurrent: () => true,
      post: (message, transfer) => send(windowId, structuredClone(message, { transfer: [...transfer ?? []] })),
    }),
    aclPersistence: persist,
    manifestPersistence: persist,
    statePersistence: {
      get: () => null, set: () => false, remove: vi.fn(), clear: vi.fn(),
      keys: () => [], calculateBytes: () => 0,
    },
    auth: { getUserPubkey: () => null, getSigner: () => null },
    config: { getNappUpdateBehavior: () => 'banner' },
    hotkeys: { executeHotkeyFromForward: vi.fn() },
    crypto: {
      verifyEvent: async () => false,
      randomUUID: () => crypto.randomUUID(),
      randomBytes: n => crypto.getRandomValues(new Uint8Array(n)),
    },
    windowManager: { createWindow: () => null },
    relayConfig: {
      addRelay: vi.fn(), removeRelay: vi.fn(), getNip66Suggestions: () => [],
      getRelayConfig: () => ({ discovery: [], super: [], outbox: [] }),
    },
  });
  for (const windowId of ['first', 'second']) {
    runtime.sessionRegistry.register(windowId, {
      pubkey: '', origin: '', type: 'nip5d', windowId, dTag,
      aggregateHash: 'a'.repeat(64), registeredAt: 1, instanceId: 'guid-' + windowId,
      provenance: 'nip-5d',
    });
  }
  return { runtime, flow };
}

it.each(['duplicate', ''])('isolates two processors of a publication whose d-tag is %j', dTag => {
  const send = vi.fn();
  const { runtime, flow } = twoProcessors(dTag, send);
  const first = { onResult: vi.fn(), onClosed: vi.fn() };
  const second = { onResult: vi.fn(), onClosed: vi.fn() };
  try {
    const a = flow.open('first', WUBL_FLOW, first), b = flow.open('second', WUBL_FLOW, second);
    if (!a || !b) throw new Error('registration did not grant a flow');
    expect(send.mock.calls).toEqual([
      ['first', { type: 'flow.opened', flowId: a.flowId, ...WUBL_FLOW }],
      ['second', { type: 'flow.opened', flowId: b.flowId, ...WUBL_FLOW }],
    ]);
    const pull = a.pull(0, 1, { type: 'render', t0: 0, frames: 1 });
    if (!pull) throw new Error('pull refused');
    const payload = { type: 'block', t0: 0, frames: 1, pcm: Float32Array.of(0.125, -0.5) };
    const result = { type: 'flow.pull.result', flowId: a.flowId, id: pull, payload };
    runtime.handleMessage('second', result);
    expect(a.outstanding).toBe(1);
    expect(first.onResult).not.toHaveBeenCalled();
    runtime.handleMessage('first', result);
    runtime.handleMessage('first', result);
    expect(first.onResult).toHaveBeenCalledExactlyOnceWith({ id: pull, payload });
    expect(second.onResult).not.toHaveBeenCalled();
    runtime.destroyWindow('first');
    expect(first.onClosed).toHaveBeenCalledExactlyOnceWith('revoked');
    expect(a.signal(null)).toBe(false);
    expect(b.signal({ type: 'capture', id: 'key' })).toBe(true);
    expect(second.onClosed).not.toHaveBeenCalled();
  } finally { runtime.destroy(); }
});
