import { expect, it, vi } from 'vitest';
import { installGuest } from '@sandwichfarm/flow/guest';
import { mountIframe } from '@sandwichfarm/flow/iframe';
import { AUDIO_PROFILE, PROTOCOL_VERSION } from '@wubl/protocol';
import { runFlow } from '../src/flow-page.ts';

vi.mock('@sandwichfarm/flow/iframe', () => ({ mountIframe: vi.fn() }));

it('rejects unsolicited preset edits during headless conformance and releases the binding', async () => {
  const { port1, port2 } = new MessageChannel();
  const dispose = vi.fn(() => port1.close());
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', { body: {}, createElement: () => ({}) });
  try {
    vi.mocked(mountIframe).mockResolvedValueOnce({ frame: document.createElement('iframe'), port: port1, dispose });
    const guest = installGuest(port2);
    guest.define({
      profile: AUDIO_PROFILE, type: 'hello', protocol: PROTOCOL_VERSION, transport: 'flow',
      name: 'Tone', role: 'instrument', pages: [], encodings: ['f32'],
      params: [{ id: 'volume', name: 'Level', min: 0, max: 1, default: 0.4 }],
    }, {
      signal() { guest.signal({ type: 'param.batch', changes: [{ id: 'volume', value: 0.75 }] }); },
      process() { throw new Error('Invalid startup reached render'); },
    });
    const source = { html: '<title>Tone</title>' };
    await expect(runFlow({ source, digest: 'a'.repeat(64), timeoutMs: 1500 })).rejects.toThrow('Unexpected presentation message');
    expect(dispose).toHaveBeenCalledOnce();
  } finally {
    port1.close();
    port2.close();
    vi.unstubAllGlobals();
  }
});
