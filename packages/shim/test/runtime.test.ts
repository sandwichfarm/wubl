import { afterEach, expect, it, vi } from 'vitest';
import type { installWublRuntime } from '../src/index.ts';

afterEach(() => { vi.unstubAllGlobals(); });

function receive(port: MessagePort): Promise<{ type: string; id: string; payload?: unknown }> {
  return new Promise((resolve) => { port.onmessage = (event) => resolve(event.data); });
}

it('routes only the active prelude domains on one NIP-5D port and preserves stereo Float32 blocks', async () => {
  const postMessage = vi.fn<(msg: { type: string }, target: string, ports: MessagePort[]) => void>();
  vi.stubGlobal('window', { parent: { postMessage } });
  vi.stubGlobal('napplet', undefined);
  vi.stubGlobal('WublShim', undefined);
  await import('../src/prelude.ts');
  const { install } = Reflect.get(globalThis, 'WublShim') as { install: typeof installWublRuntime };
  const full = install();
  const [hello, target, ports] = postMessage.mock.calls[0]!;
  const port = ports[0]!;
  const changed = vi.fn();
  const theme = full.theme!.onChanged(changed);
  const channel = full.inc!.channel.onOpened((ch) => ch.on(({ payload }) => ch.emit(payload)));
  try {
    expect(hello.type).toBe('napplet.hello');
    expect(target).toBe('*');
    expect(Reflect.get(globalThis, 'napplet')).toBe(full);
    const inc = install({ domains: ['inc', 'inc', 'relay'] });
    expect(Object.keys(inc)).toEqual(['inc']);
    const colors = { background: '#0A0A0C', text: '#EDEDF0', primary: '#3D7BFF' };
    port.postMessage({ type: 'theme.changed', theme: { colors } });
    port.postMessage({ type: 'inc.channel.opened', channelId: 'stereo', peer: 'shell' });
    const samples = Float32Array.of(0.1250001, -0.75, 1 / 48000, 0);
    const payload = { type: 'block', frames: 2, t0: 512, pcm: samples.slice() };
    const echo = receive(port);
    port.postMessage({ type: 'inc.channel.event', channelId: 'stereo', sender: 'shell', payload });
    payload.pcm.fill(0);
    expect(await echo).toEqual({ type: 'inc.channel.emit', channelId: 'stereo', payload: { ...payload, pcm: samples } });
    // The earlier theme notification has now been consumed while the allowlist excluded theme.
    expect(changed).not.toHaveBeenCalled();

    const restored = install();
    port.postMessage({ type: 'theme.changed', theme: { colors } });
    const request = receive(port);
    const pending = restored.resource!.info();
    const { type, id } = await request;
    expect(type).toBe('resource.info');
    const info = { schemes: [], maxBytes: 4096 };
    port.postMessage({ type: 'resource.info.result', id, info });
    await expect(pending).resolves.toEqual(info);
    expect(changed).toHaveBeenCalledExactlyOnceWith({ colors });
    expect(postMessage).toHaveBeenCalledOnce();
  } finally {
    channel.close();
    theme.close();
    port.close();
  }
});
