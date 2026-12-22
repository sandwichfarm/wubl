import { expect, it, vi } from 'vitest';
import { createRuntime, type RuntimeAdapter } from '@kehto/runtime';

function twoEndpoints(sendToNapplet: RuntimeAdapter['sendToNapplet']) {
  const persist = { persist: vi.fn(), load: () => null };
  const runtime = createRuntime({
    sendToNapplet,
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
      pubkey: '', origin: '', type: 'nip5d', windowId, dTag: 'duplicate',
      aggregateHash: 'a'.repeat(64), registeredAt: 1, instanceId: 'guid-' + windowId,
      provenance: 'nip-5d',
    });
  }
  return runtime;
}

it('excludes the sender from broadcasts while reaching a second instance of the same publication', () => {
  const send = vi.fn<RuntimeAdapter['sendToNapplet']>(() => true);
  const runtime = twoEndpoints(send);
  try {
    const sender = runtime.getIncEndpointId('first');
    expect(sender).toBeTruthy();
    expect(runtime.getIncEndpointId('second')).not.toBe(sender);
    for (const id of ['first', 'second']) {
      runtime.handleMessage('first', { type: 'inc.channel.open', id, target: runtime.getIncEndpointId(id) });
    }
    const opened = send.mock.calls.filter(([, message]) => 'type' in message && message.type === 'inc.channel.open.result');
    expect(opened).toHaveLength(2);
    const payload = { input: Float32Array.of(0.5, -0.5) };
    const self = opened[0]![1];
    if (!('channelId' in self)) throw Error('Expected a self channel');
    send.mockClear();
    runtime.handleMessage('first', { type: 'inc.channel.emit', channelId: self.channelId, payload });
    expect(send.mock.calls).toEqual([['first', expect.objectContaining({ type: 'inc.channel.event', sender, payload })]]);
    send.mockClear();
    runtime.handleMessage('first', { type: 'inc.channel.broadcast', payload });
    expect(send.mock.calls).toEqual([['second', expect.objectContaining({ type: 'inc.channel.event', sender, payload })]]);
    send.mockClear();
    runtime.destroyWindow('first');
    expect(send.mock.calls).toEqual([['second', expect.objectContaining({ type: 'inc.channel.closed', reason: 'peer destroyed' })]]);
  } finally {
    runtime.destroy();
  }
});
