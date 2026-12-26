import { expect, it, vi } from 'vitest';
import type { Hello, Render } from '@wubl/protocol';
import { OfflineSpans } from '../src/audio/offline-spans.ts';
import { BLOCK } from '../src/audio/backend.ts';
import { builtinPin } from '../src/builtin-projection.ts';
import { attach, instrument, playable, rig } from './simulated-studio.ts';

const synth = { id: 'synth', kind: 'poly', pin: builtinPin('poly'), params: {} };
const echo = { id: 'echo', kind: 'fx-delay', pin: builtinPin('fx-delay'), params: {} };
const whole = [{ only: null }];
const direct: Hello = { ...instrument, transport: 'flow', offlineSpans: true };
const t = 2 ** 33;
const request = (i: number, patch: Partial<Render> = {}): Render => ({
  type: 'render', offline: true, t0: t + BLOCK * i, frames: BLOCK, playing: true, bpm: 120, events: [], ...patch,
});
const output = (size: number) => Float32Array.from({ length: size * 2 }, (_, i) => (i % 41) / 100);

async function fixture() {
  const { studio } = rig(playable(synth, [echo]));
  const lead = await attach(studio, synth, direct);
  const fx = await attach(studio, echo, { ...direct, role: 'effect' });
  const hooks = { aborted: vi.fn(() => false), sent: vi.fn(), stop: vi.fn(), deliver: vi.fn() };
  const make = () => new OfflineSpans(new Set([lead.session, fx.session]), hooks);
  lead.send.mockClear();
  fx.send.mockClear();
  return { studio, lead, fx, hooks, make, router: make() };
}

it('keeps effect order and final samples identical across grouped and separate exports', async () => {
  const { studio, lead, fx } = await fixture();
  const pulls: Render[] = [];
  const inputs: Render[] = [];
  lead.respond(m => {
    pulls.push(m);
    return Float32Array.from({ length: m.frames * 2 }, (_, i) => (i % (2 * BLOCK)) / 4096);
  });
  fx.respond(m => {
    inputs.push(m);
    if (!(m.input instanceof Float32Array)) throw Error('missing effect input');
    return m.input.map(x => x / 2);
  });
  const bounce = () => studio.renderBuffers({ endTick: 960 }, 0, whole);
  const together = await bounce();
  const intervals = (list: Render[]) => list.map(m => [m.t0, m.frames, m.offlineBlockFrames]);
  expect(intervals(inputs)).toEqual(intervals(pulls));
  expect(pulls.some(m => m.frames === 8 * BLOCK)).toBe(true);
  expect(pulls.every(m => !m.events.length || m.frames === BLOCK)).toBe(true);
  const count = pulls.length;
  pulls.length = 0;
  lead.session.info.hello = { ...direct, transport: 'legacy' };
  const separate = await bounce();
  expect(pulls.length).toBeGreaterThan(count);
  expect(pulls.every(m => m.frames === BLOCK && !m.offlineBlockFrames)).toBe(true);
  expect(together.pcm[0]!.some(x => x !== 0)).toBe(true);
  expect(together.pcm).toEqual(separate.pcm);
  expect(studio['offlineSpans']).toBeUndefined();
  expect([lead.session.outstanding, fx.session.outstanding]).toEqual([0, 0]);
});

it('preserves event, tempo, play, gap, recording and live boundaries', async () => {
  const { lead, router, hooks } = await fixture();
  const requests = [
    request(0), request(1), request(2, { events: [{ kind: 'panic', t: t + 2 * BLOCK }] }),
    request(3), request(4, { bpm: 80 }), request(5, { playing: false, bpm: 80 }),
    request(8, { playing: false, bpm: 80 }), request(9, { recording: true }),
    request(10, { offline: undefined }), request(11, { sidechain: output(BLOCK) }),
    request(12, { frames: 128 }), request(13),
  ];
  for (const m of requests) router.send(lead.session, m);
  expect(lead.send).toHaveBeenCalledTimes(requests.length - 2);
  router.flush();
  expect(lead.send.mock.calls.map(([m]) => m)).toEqual([
    request(0, { frames: 2 * BLOCK, offlineBlockFrames: BLOCK }), ...requests.slice(2),
  ]);
  expect(hooks.sent).toHaveBeenCalledTimes(requests.length - 1);
});

it.each(['unverified', 'legacy', 'unmarked', 'role', 'reports', 'samples', 'sidechain', 'encoding'])(
  'never groups a device outside the verified contract (%s)', async reason => {
    const { lead, make } = await fixture();
    const s = lead.session;
    if (reason === 'unverified') s.handle = { ...s.handle, hash: '0'.repeat(64) };
    if (reason === 'legacy') s.info.hello = { ...direct, transport: 'legacy' };
    if (reason === 'unmarked') s.info.hello = { ...instrument, transport: 'flow' };
    if (reason === 'role') s.info.hello = { ...direct, role: 'effect' };
    if (reason === 'encoding') s.encoding = 'i16b64';
    if (reason === 'reports' || reason === 'samples' || reason === 'sidechain') s.info.hello = { ...direct, [reason]: true };
    const router = make();
    router.send(s, request(0));
    router.send(s, request(1));
    expect(lead.send.mock.calls.map(([m]) => m)).toEqual([request(0), request(1)]);
  },
);

it('checks the whole reply before exposing any samples and retires it exactly once', async () => {
  const { lead, router, hooks } = await fixture();
  for (let i = 0; i < 16; i++) router.send(lead.session, request(i));
  const reply = { t0: t, frames: BLOCK * 8, pcm: output(BLOCK * 8) };
  reply.pcm[reply.pcm.length - 1] = NaN;
  expect(router.accept(lead.session, reply)).toBe(true);
  expect(router.accept(lead.session, reply)).toBe(false);
  expect(router.accept(lead.session, { ...reply, t0: t + 8 * BLOCK, frames: BLOCK })).toBe(true);
  expect(hooks.stop).toHaveBeenCalledTimes(2);
  expect(hooks.deliver).not.toHaveBeenCalled();
});

it('isolates sibling buffers and keeps borrowed or unrelated inputs outside the effect queue', async () => {
  const { lead, fx, router, hooks } = await fixture();
  const reply = { t0: t, frames: BLOCK * 4, pcm: output(BLOCK * 4) };
  const stages: Float32Array[] = [];
  hooks.deliver.mockImplementation((_, frame: number, pcm: Float32Array) => {
    const i = (frame - t) / BLOCK;
    stages.push(pcm);
    if (i === 3) fx.session.info = { ...fx.session.info, track: 1 };
    router.send(fx.session, request(i, { input: pcm }), i !== 2);
  });
  for (let i = 0; i < 4; i++) router.send(lead.session, request(i));
  router.flush();
  router.accept(lead.session, reply);
  expect(new Set(stages.map(view => view.buffer)).size).toBe(4);
  expect(fx.send.mock.calls).toEqual([
    [request(0, { frames: 2 * BLOCK, offlineBlockFrames: BLOCK, input: reply.pcm.slice(0, 4 * BLOCK) }), true],
    [request(2, { input: stages[2]! }), false], [request(3, { input: stages[3]! }), true],
  ]);
  structuredClone(stages[0], { transfer: [stages[0]!.buffer] });
  expect(stages[1]!.length).toBe(BLOCK * 2);
  expect(reply.pcm.length).toBe(8 * BLOCK);
});

it('passes a complete validated offline allocation through a sole effect owner without splitting or joining PCM', async () => {
  const { lead, fx, router, hooks } = await fixture();
  const frames = 8 * BLOCK;
  const pcm = output(frames);
  const expected = pcm.slice();
  const delegated: Float32Array[] = [];
  const views: Float32Array[] = [];
  const copied = vi.spyOn(pcm, 'slice');
  hooks.deliver.mockImplementation((_, frame: number, view: Float32Array) => {
    views.push(view);
    router.send(fx.session, request((frame - t) / BLOCK, { input: view }), true);
  });
  fx.send.mockImplementation((message, grant) => {
    const { input } = message as Render;
    if (!(input instanceof Float32Array) || input !== pcm || !grant) throw Error('missing whole span grant');
    delegated.push(structuredClone(input, { transfer: [input.buffer] }));
  });
  for (let i = 0; i < 8; i++) router.send(lead.session, request(i));
  expect(router.accept(lead.session, { t0: t, frames, pcm }, pcm)).toBe(true);
  expect(hooks.stop).not.toHaveBeenCalled();
  expect(copied).not.toHaveBeenCalled();
  expect(delegated).toEqual([expected]);
  expect(views).toHaveLength(8);
  expect(views.every(v => v.buffer === pcm.buffer && v.byteLength === 0)).toBe(true);
});

it('keeps sibling samples private across an event, a dry tap, a sidechain and a partial group', async () => {
  const { lead, fx, router, hooks } = await fixture();
  const frames = 5 * BLOCK;
  const pcm = output(frames);
  const slices: Float32Array[] = [];
  hooks.deliver.mockImplementation((_, frame: number, view: Float32Array) => {
    const i = (frame - t) / BLOCK;
    slices.push(view);
    if (i === 4) router.send(fx.session, request(i, { sidechain: view }));
    else {
      const events = i === 2 ? [{ kind: 'panic' as const, t: frame }] : [];
      router.send(fx.session, request(i, { input: view, events }), i !== 3);
    }
  });
  for (let i = 0; i < 5; i++) router.send(lead.session, request(i));
  router.flush();
  router.accept(lead.session, { t0: t, frames, pcm }, pcm);
  expect(slices.every(view => view.buffer === pcm.buffer)).toBe(true);
  expect(fx.send.mock.calls).toHaveLength(4);
  for (const [message, grant] of fx.send.mock.calls) {
    const m = message as Render;
    const sample = m.input ?? m.sidechain;
    if (!(sample instanceof Float32Array)) throw Error('missing PCM');
    expect(sample.buffer).not.toBe(pcm.buffer);
    expect(sample.buffer.byteLength).toBe(m.frames * 2 * Float32Array.BYTES_PER_ELEMENT);
    expect(sample).toEqual(pcm.subarray(2 * (m.t0 - t), 2 * (m.t0 - t + m.frames)));
    if (m.input) expect(grant).toBe(true);
    structuredClone(sample, { transfer: [sample.buffer] });
  }
  expect(pcm).toEqual(output(frames));
});

it('joins re-ordered views into a distinct span and rejects an unrelated validation token', async () => {
  const { lead, fx, router, hooks } = await fixture();
  const frames = 2 * BLOCK;
  const pcm = output(frames);
  const reordered = [pcm.subarray(BLOCK * 2), pcm.subarray(0, BLOCK * 2)];
  hooks.deliver.mockImplementation((_, frame: number) => {
    const i = (frame - t) / BLOCK;
    router.send(fx.session, request(i, { input: reordered[i] }), true);
  });
  for (let i = 0; i < 4; i++) {
    router.send(lead.session, request(i));
    if (i % 2) router.flush();
  }
  router.accept(lead.session, { t0: t, frames, pcm }, pcm);
  const joined = (fx.send.mock.calls[0]![0] as Render).input;
  expect(joined).not.toBe(pcm);
  expect(joined).toEqual(Float32Array.from([...reordered[0]!, ...reordered[1]!]));
  router.accept(lead.session, { t0: t + frames, frames, pcm: output(frames).fill(NaN) }, pcm);
  expect(hooks.stop).toHaveBeenCalledOnce();
  expect(hooks.deliver).toHaveBeenCalledTimes(2);
});

it('abandons pending work on cancellation, including during delivery', async () => {
  const { lead, fx, router, hooks } = await fixture();
  for (let i = 0; i < 8; i++) router.send(lead.session, request(i));
  hooks.deliver.mockImplementationOnce((_, _frame, pcm) => {
    router.send(fx.session, request(0, { input: pcm }), true);
    hooks.aborted.mockReturnValue(true);
  });
  const reply = { t0: t, frames: BLOCK * 8, pcm: output(BLOCK * 8) };
  router.accept(lead.session, reply);
  router.send(lead.session, request(8));
  expect(router.accept(lead.session, reply)).toBe(true);
  router.flush();
  expect(hooks.deliver).toHaveBeenCalledOnce();
  expect(lead.send).toHaveBeenCalledOnce();
  expect(fx.send).not.toHaveBeenCalled();
  expect(hooks.stop).not.toHaveBeenCalled();
});

it('reports a refused effect pull without waiting forever for an unsent reply', async () => {
  const { studio, lead, fx } = await fixture();
  lead.respond(m => output(m.frames));
  fx.respond(m => {
    if (m.offlineBlockFrames) throw Error('effect route unavailable');
    return output(m.frames);
  });
  const wait = vi.fn();
  const bounce = studio.renderBuffers({ endTick: 480 }, 0, whole, undefined, { onWait: wait });
  await expect(bounce).rejects.toMatchObject({ diagnostic: {
    error: 'module_stopped', module: { id: echo.id, chain: 1 },
  } });
  expect(wait).not.toHaveBeenCalled();
  expect(studio.exporting).toBe(false);
  expect(fx.session.outstanding).toBe(0);
  expect(studio['offlineSpans']).toBeUndefined();
});
