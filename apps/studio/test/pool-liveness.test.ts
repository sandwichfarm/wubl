import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { DspRenderer, Projection } from '../src/audio/wasm/renderer.ts';
import { FRAMES } from '../../../experiments/dsp-wasm/host/chain.ts';
import { rate, start, polyPatch } from './dsp-fixtures.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('does not terminate a healthy pool lane when a delayed main thread drains clocks before replies', async () => {
  const terminate = vi.fn();
  vi.stubGlobal('navigator', { hardwareConcurrency: 2 });
  vi.stubGlobal('fetch', async (url: URL) => new Response(new Uint8Array(readFileSync(url))));
  vi.stubGlobal('Worker', class { postMessage() {} terminate = terminate; });
  vi.stubGlobal('MessageChannel', class {
    port1 = { postMessage() {}, addEventListener() {}, close() {} };
    port2 = {};
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  const renderer = new DspRenderer('pool', {
    native: false, send: vi.fn(), mixerPort: () => new MessageChannel().port2,
  }, rate);
  await renderer.prepare();
  const done = vi.fn();
  for (const track of [0, 1]) {
    const synth = new Projection('inst' + track, 'poly', { ...polyPatch });
    const submit = (t0: number) => renderer.render({ track, modules: [synth], events: [[]], direct: true, t0 }, done);
    expect(submit(start)).toBe(true);
    expect(submit(start + FRAMES)).toBe(true);
    renderer.receive({ t: 'dspReady', track, token: track + 1 });
  }
  expect(renderer.workers).toBe(1);
  renderer.advance(start - 2 * FRAMES);
  now.mockReturnValue(75);
  renderer.advance(start - FRAMES);
  renderer.advance(start);
  expect(terminate).not.toHaveBeenCalled();
  now.mockReturnValue(84);
  renderer.receive({ t: 'dspDone', track: 1, token: 2, t0: start, ms: [1] });
  renderer.advance(start + 128);
  now.mockReturnValue(97);
  renderer.advance(start + 256);
  expect(terminate).not.toHaveBeenCalled();
  expect(done).toHaveBeenCalledExactlyOnceWith([1], undefined);
  // A genuinely stalled port still triggers fallback, even without a close event.
  now.mockReturnValue(105);
  renderer.advance(start + 384);
  expect(terminate).toHaveBeenCalledOnce();
  expect(renderer.active).toBe(0);
  expect(done).toHaveBeenCalledTimes(4);
  expect(done).toHaveBeenLastCalledWith([], undefined, 'DSP worker missed the fallback deadline');
});
