import { expect, it, vi } from 'vitest';
import type { DevicePin, DeviceRef } from '@wubl/engine';
import type { Hello, Render } from '@wubl/protocol';
import { BLOCK } from '../src/audio/backend.ts';
import { RenderWatch } from '../src/audio/render-watch.ts';
import { builtinPin } from '../src/builtin-projection.ts';
import { attach, instrument, playable, rig } from './simulated-studio.ts';

type Projection = DevicePin['projection'];
const device = (kind: string, projection: Projection): DeviceRef => ({
  id: kind, kind, pin: builtinPin(kind, projection), params: {},
});
const song = { endTick: 1920 };
const whole = [{ only: null }];
const voice = device('acid', 'iframe');

/** Drive the real planner and mixer. Only processor execution and the asynchronous port are simulated. */
async function bounce(source: Projection, insert: Projection, asynchronous: boolean) {
  const synth = device('acid', source);
  const echo = device('fx-saturate', insert);
  const { studio } = rig(playable(synth, [echo]));
  const hello: Hello = asynchronous ? { ...instrument, transport: 'flow', offlineSpans: true } : instrument;
  const a = await attach(studio, synth, hello);
  const b = await attach(studio, echo, { ...hello, role: 'effect' });
  let groups = 0;
  const deliver = (port: typeof a, ref: DeviceRef, request: Render, pcm: Float32Array) => {
    if (!asynchronous) return pcm;
    const { t0, frames } = request;
    if (frames > BLOCK) groups++;
    void Promise.resolve().then(() => studio['onDeviceMessage'](port.session, ref, { type: 'block', t0, frames, pcm }, pcm));
  };
  a.respond(m => deliver(a, synth, m, Float32Array.from({ length: 2 * m.frames }, (_, i) => (i % (2 * BLOCK)) / 4096)));
  b.respond(m => {
    if (!(m.input instanceof Float32Array)) throw Error('missing effect input');
    const input = asynchronous ? structuredClone(m.input, { transfer: [m.input.buffer] }) : m.input;
    return deliver(b, echo, m, input.map(x => x / 2));
  });
  const result = await studio.renderBuffers(song, 0, whole);
  if (asynchronous) expect(groups).toBeGreaterThan(0);
  expect(result.skipped).toEqual([]);
  expect([a.session.outstanding, b.session.outstanding]).toEqual([0, 0]);
  return result.pcm[0]!;
}

it('releases pending rows on completion without waiting for a timer and preserves exact mixed-graph PCM', async () => {
  const reference = await bounce('iframe', 'iframe', false);
  expect(reference.length).toBeGreaterThan(32 * BLOCK * 2);
  expect(reference.some(x => x > 0)).toBe(true);
  const words = new Uint32Array(reference.buffer, reference.byteOffset, reference.length);
  for (const source of ['iframe', 'wasm'] as const) {
    for (const insert of ['iframe', 'wasm'] as const) {
      const actual = await bounce(source, insert, true);
      const bits = new Uint32Array(actual.buffer, actual.byteOffset, actual.length);
      expect(bits.length).toBe(words.length);
      expect(bits.every((x, i) => x === words[i])).toBe(true);
    }
  }
});

it('keeps waiting interruptible under backpressure without a new reply or timer tick', async () => {
  const { studio } = rig(playable(voice));
  const pad = await attach(studio, voice);
  let sent = 0;
  pad.respond(() => { sent++; return undefined; });
  const file = studio.renderBuffers(song, 0, whole);
  const failure = expect(file).rejects.toMatchObject({ diagnostic: { error: 'cancelled', stage: 'rendering' } });
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toBe(33);
  expect(studio.cancelRender()).toBe(true);
  await failure;
  expect(sent).toBe(33);
  expect(pad.session.outstanding).toBe(0);
});

it('services queued UI cancellation when fast completions stay in the same task', async () => {
  const { studio } = rig(playable(voice));
  const pad = await attach(studio, voice);
  pad.respond(m => new Float32Array(m.frames * 2));
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const file = studio.renderBuffers(song, 0, whole, progress => {
    if (progress === 0 || now > 0) return;
    now = 17;
    setTimeout(() => studio.cancelRender(), 0);
  });
  const failure = expect(file).rejects.toMatchObject({ diagnostic: { error: 'cancelled', stage: 'rendering' } });
  await Promise.all([failure, vi.advanceTimersByTimeAsync(1)]);
  expect(studio.exporting).toBe(false);
});

it('avoids scheduling a timer if a synchronous flush already made room', () => {
  const watch = new RenderWatch(0);
  expect(watch.waitForRow(1)).toBeUndefined();
  watch.dispose();
});

it.each([0, 6000])('refills a bounded span after separate terminal replies with %i tail frames', async tail => {
  const echo = device('fx-saturate', 'iframe');
  const { studio } = rig(playable(voice, [echo]));
  const source = await attach(studio, voice, { ...instrument, transport: 'flow', offlineSpans: true });
  const sink = await attach(studio, echo, { ...instrument, role: 'effect' });
  const replies: Render[] = [], widths: number[] = [];
  source.respond(m => {
    widths.push(m.frames / BLOCK);
    return new Float32Array(m.frames * 2).fill(0.25);
  });
  sink.respond(m => { replies.push(m); return undefined; });
  vi.spyOn(performance, 'now').mockReturnValue(0);
  const depth: number[] = [];
  const progress: number[] = [];
  const outputs = [...whole, { only: new Set([0]), tap: 'post-fx' as const }];
  const file = studio.renderBuffers(song, tail / 48000, outputs, value => progress.push(value));
  await vi.advanceTimersByTimeAsync(0);
  const initial = widths.length;
  const start = replies[0]!.t0;
  while (replies.length) {
    expect(progress.at(-1)).toBeLessThan(1);
    depth.push(replies.length);
    const { t0, frames } = replies.shift()!;
    expect(t0).toBe(start + (depth.length - 1) * BLOCK);
    sink.reply({ type: 'block', t0, frames, pcm: new Float32Array(frames * 2).fill(depth.length / 512) });
    // The next terminal reply is a separate task, like a reply from the master bus.
    await vi.advanceTimersByTimeAsync(0);
  }
  const result = await file;
  expect(depth.slice(0, 9)).toEqual([33, 32, 31, 30, 29, 28, 27, 26, 33]);
  expect(Math.max(...depth)).toBe(33);
  expect(widths[initial]).toBe(8);
  expect(widths.reduce((sum, width) => sum + width, 0)).toBe(depth.length);
  expect(result.frames).toBe(result.bodyFrames + tail);
  expect(depth).toHaveLength(Math.ceil(result.frames / BLOCK));
  expect(progress).toEqual([...depth.keys()].filter(i => i % 32 === 0).map(i => i / depth.length).concat(1));
  expect(result.pcm[0]).toHaveLength(result.frames * 2);
  expect(result.pcm[0]!.at(-1)).toBeGreaterThan(0);
  expect(result.pcm[1]).toHaveLength(result.frames * 2);
  expect(result.pcm[1]!.every((x, i) => x === (1 + Math.floor(i / (BLOCK * 2))) / 512)).toBe(true);
  expect(result.skipped).toEqual([]);
  expect([source.session.outstanding, sink.session.outstanding]).toEqual([0, 0]);
});
