import { afterEach, expect, it, vi } from 'vitest';
import { connect } from '@sandwichfarm/flow/session';
import type { Ready, Result } from '@sandwichfarm/flow/types';
import { AUDIO_PROFILE, decodeNativeAudioResult, encodeNativeAudioWork, type Hello, WUBL_FLOW } from '@wubl/protocol';
import type { LegacyDeviceApi } from '@wubl/sdk';
import { guardLegacyGuest } from '../src/legacy-supervision-guard.ts';

vi.mock('../src/legacy-supervision-guard.ts', () => ({ guardLegacyGuest: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const hello = {
  type: 'hello', protocol: '0.1.0', name: 'Old', role: 'effect', encodings: ['i16b64'], params: [], pages: [],
} as const satisfies Hello;
const configure = {
  type: 'configure', protocol: '0.6.0', sampleRate: 48000, channels: 2, encoding: 'f32', blockFrames: 2,
};

it('bootstraps one masked API and translates a delayed INC-only document over native FLOW', async () => {
  const postMessage = vi.fn<(message: object, origin: string, ports: MessagePort[]) => void>();
  const frame = Object.assign(new EventTarget(), { parent: { postMessage } });
  vi.stubGlobal('window', frame);
  await import('../src/legacy-guest.ts');
  expect(guardLegacyGuest).toHaveBeenCalledBefore(postMessage);
  expect(postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'napplet.hello' }, '*', [expect.any(MessagePort)]);
  expect(frame).not.toHaveProperty('flow');
  const descriptor = Object.getOwnPropertyDescriptor(frame, 'napplet')!;
  expect(descriptor).toMatchObject({ configurable: false, writable: false });
  const api: { inc: LegacyDeviceApi } = descriptor.value;
  expect(Object.keys(api)).toEqual(['flow']);
  expect(Object.getOwnPropertyNames(api.inc)).toEqual(['channel']);
  expect(Object.getOwnPropertyNames(api.inc.channel)).toEqual(['onOpened']);
  expect([api, api.inc, api.inc.channel].every(Object.isFrozen)).toBe(true);
  const closed = Promise.withResolvers<string>();
  const ready = Promise.withResolvers<Ready>();
  const result = Promise.withResolvers<Result>();
  const configured = Promise.withResolvers<void>();
  const signals: unknown[] = [];
  const session = connect(postMessage.mock.calls[0]![2][0]!, {
    generation: 1, offer: { profile: AUDIO_PROFILE, rate: 48000, minor: 0,
      capacity: WUBL_FLOW.capacity, carrier: 'native', maxBytes: 512 * 1024 },
    onSignal(meta) { signals.push(meta); if (signals.length === 2) configured.resolve(); },
    onReady: ready.resolve, onClosed: closed.resolve, onResult: result.resolve,
  });
  const messages: unknown[] = [];
  try {
    api.inc.channel.onOpened(channel => {
      channel.on(({ payload }) => {
        messages.push(payload);
        const m = payload as { type: string; input?: string };
        if (m.type === 'configure') channel.emit({ type: 'ready' });
        if (m.type === 'render') queueMicrotask(() => channel.emit({ type: 'block', t0: 100, frames: 2, pcm: m.input }));
      });
      channel.emit(hello);
    });
    expect(await ready.promise).toMatchObject({ carrier: 'native', capacity: 1 });
    expect(session.signal(configure)).toBe(true);
    await configured.promise;
    expect(signals).toEqual([{ ...hello, encodings: ['f32'], transport: 'flow', legacy: true }, { type: 'ready' }]);
    const input = Float32Array.of(0, 1, 0.125, -0.5);
    const render = { type: 'render', t0: 100, frames: 2, bpm: 120, playing: true, events: [], input };
    expect(session.work(encodeNativeAudioWork(render, hello))).toBeGreaterThan(0);
    const block = decodeNativeAudioResult(await result.promise);
    expect(messages).toEqual([{ ...configure, encoding: 'i16b64' }, { ...render, input: expect.any(String) }]);
    expect(block.pcm).toEqual(Float32Array.of(0, 1, 4096 / 32767, -16383 / 32767));
    expect(session.available).toBe(1);
    frame.dispatchEvent(new Event('messageerror'));
    expect(await closed.promise).toBe('peer-closed');
  } finally { session.close(); }
});
