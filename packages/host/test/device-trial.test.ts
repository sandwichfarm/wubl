import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PROTOCOL_VERSION } from '@wubl/protocol';
import { checkDeviceAudio } from '../src/device-trial.ts';

type Port = Parameters<typeof checkDeviceAudio>[0];
type Message = Record<string, unknown>;
const options = { sampleRate: 48000, frames: 16, bpm: 132, timeoutMs: 1500 };
const { frames, sampleRate } = options;
const ready = { type: 'ready' };
const block = (t0: number, x = 0) => ({ type: 'block', frames, t0, pcm: new Float32Array(frames * 2).fill(x, -1) });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function trial(inbox: Message[], overrides: Partial<Port> = {}) {
  const sent: Message[] = [];
  const deadlines: number[] = [];
  const played: Message[] = [];
  const port: Port = {
    hello: { role: 'instrument' }, enc: 'f32', inbox,
    send(message, grant) {
      if (message.playing && played.length) inbox.push(played.shift()!);
      if (grant) {
        const pcm = message.input;
        if (!(pcm instanceof Float32Array)) throw new Error('transfer without exclusive Float32 samples');
        expect(pcm.buffer.byteLength).toBe(frames * 8);
        sent.push(structuredClone(message, { transfer: [pcm.buffer] }));
        expect(pcm.byteLength).toBe(0);
      } else {
        expect(message.input instanceof Float32Array).toBe(false);
        sent.push(message);
      }
    },
    async waitFor(matches, deadline) {
      deadlines.push(deadline);
      const i = inbox.findIndex(matches);
      return i < 0 ? null : inbox.splice(i, 1)[0]!;
    },
    fault: () => null,
    ...overrides,
  };
  return { port, sent, deadlines, played };
}

it('preserves the shared silent deadline, checks duplicate replies for 60 ms and restores before audio', async () => {
  const { port, sent, deadlines } = trial([ready, block(0), { type: 'report' }]);
  const result = checkDeviceAudio(port, { ...options, restore: { params: { gain: 0.1 } } });
  await vi.advanceTimersByTimeAsync(60);
  expect(await result).toEqual({ ok: true });
  expect(deadlines).toEqual([options.timeoutMs, options.timeoutMs]);
  expect(sent).toEqual([
    { type: 'configure', protocol: PROTOCOL_VERSION, sampleRate, blockFrames: frames, channels: 2, encoding: 'f32' },
    { type: 'state.set', state: { params: { gain: 0.1 }, device: null } },
    { type: 'render', t0: 0, frames, bpm: 132, events: [], playing: false },
  ]);
});

it('rejects silence on wrong format, unsolicited replies, timeout, nonfinite output or channel fault', async () => {
  for (const inbox of [[], [ready], [ready, block(1)], [ready, { ...block(0), frames: 2 }],
    [ready, block(0, NaN)], [ready, block(0, Infinity)], [ready, block(0), block(0)]]) {
    const result = checkDeviceAudio(trial(inbox).port, options);
    await vi.advanceTimersByTimeAsync(60);
    expect(await result).toEqual({ ok: false, reason: 'bad test render' });
  }
  const { port } = trial([ready, block(0)], { fault: () => 'closed' });
  const result = checkDeviceAudio(port, options);
  await vi.advanceTimersByTimeAsync(60);
  expect(await result).toEqual({ ok: false, reason: 'closed' });
});

it('issues one held note and checks every sample of four played blocks', async () => {
  const inbox = [ready, block(0)];
  const { port, sent: requests, deadlines, played } = trial(inbox);
  const run = checkDeviceAudio(port, { ...options, exercise: true });
  await vi.advanceTimersByTimeAsync(59);
  expect(requests).toHaveLength(2);
  played.push(block(frames, -4), block(2 * frames, 1), block(3 * frames), block(4 * frames));
  await vi.advanceTimersByTimeAsync(1);
  expect(await run).toEqual({ ok: true, peak: 4 });
  expect(requests.slice(2).map((m) => m.events)).toEqual([[{ t: frames, kind: 'on', note: 60, vel: 0.8 }], [], [], []]);
  expect(deadlines.slice(2)).toEqual(Array(4).fill(options.timeoutMs + 60));
});

it('grants each exact Float32 stimulus once and never grants encoded strings', async () => {
  for (const enc of ['f32', 'i16b64'] as const) {
    const inbox = [ready, block(0)];
    const { port, sent, played } = trial(inbox, { hello: { role: 'effect' }, enc });
    const result = checkDeviceAudio(port, { ...options, exercise: true });
    await vi.advanceTimersByTimeAsync(59);
    played.push(...Array.from({ length: 4 }, (_, i) => block((i + 1) * frames)));
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toEqual({ ok: true, peak: 0 });
    const renders = sent.slice(1);
    expect(renders.every((m) => Array.isArray(m.events) && !m.events.length)).toBe(true);
    if (enc === 'i16b64') expect(renders.every((m) => typeof m.input === 'string')).toBe(true);
    else {
      expect(renders[0]!.input).toEqual(new Float32Array(frames * 2));
      const t = 5 * frames - 1;
      const pair = Math.fround(0.5 * Math.sin((2 * Math.PI * 220 * t) / sampleRate));
      expect(renders[4]!.input).toMatchObject({ 30: pair, 31: pair });
    }
  }
});

it('rejects invalid played blocks even if the silent block passed', async () => {
  for (const [bad, why] of [[block(frames, NaN), 'not finite'], [block(frames, -4.5), 'too loud'],
    [block(frames + 1), 'no block'], [{ ...block(frames), frames: 9 }, 'no block']] as const) {
    const inbox = [ready, block(0)];
    const { port, played } = trial(inbox);
    const result = checkDeviceAudio(port, { ...options, exercise: true });
    await vi.advanceTimersByTimeAsync(59);
    played.push(bad);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toEqual({ ok: false, reason: expect.stringContaining(why) });
  }
});
