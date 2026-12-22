import { afterEach, expect, it, vi } from 'vitest';
import { LAYERS, Sound } from '../src/sound.ts';

class AudioPart {
  readonly outputs: AudioPart[] = [];
  connect<T extends AudioPart>(to: T) {
    this.outputs.push(to);
    return to;
  }
}

class Fader extends AudioPart {
  gain = { value: 1, setTargetAtTime: vi.fn(), setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() };
}

class Source {
  buffer!: ArrayBuffer;
  start = vi.fn();
  stop = vi.fn();
  frequency = { value: 0 };
  connect(to: Fader) { this.fader = to; return to; }
  fader!: Fader;
}

class StemClock {
  currentTime = 1;
  sampleRate = 48000;
  baseLatency = 0.006;
  outputLatency = 0.004;
  state = 'suspended';
  destination = new AudioPart();
  verb = new AudioPart();
  sources: Source[] = [];
  clicks: Source[] = [];
  gains: Fader[] = [];
  resume = vi.fn(async () => { this.state = 'running'; });
  suspend = vi.fn(async () => { this.state = 'suspended'; });
  close = vi.fn(async () => { this.state = 'closed'; });
  createGain() { const gain = new Fader(); this.gains.push(gain); return gain; }
  createBufferSource() { const src = new Source(); this.sources.push(src); return src; }
  createOscillator() { const click = new Source(); this.clicks.push(click); return click; }
  createConvolver() { return this.verb; }
  decodeAudioData(data: ArrayBuffer) { return Promise.resolve(data); }
  createBuffer(_channels: number, length: number) {
    return { getChannelData: () => new Float32Array(length) };
  }
  createAnalyser() {
    return { getFloatTimeDomainData: (data: Float32Array) => data.fill(0.125) };
  }
}

function page() {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  const ctx = new StemClock();
  vi.stubGlobal('AudioContext', class { constructor() { return ctx; } });
  const fetch = vi.fn(async (path: string) => {
    if (path === '/stems/stems.json') return Response.json({ bpm: 120, pad: 0.2, loop: 16, bars: [9, 17] });
    return new Response(new Uint8Array([LAYERS.findIndex(layer => path === '/stems/' + layer + '.mp3')]));
  });
  vi.stubGlobal('fetch', fetch);
  return { ctx, fetch, sound: new Sound() };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('starts the five stems together on demand and resumes the same loop after a pause', async () => {
  const { ctx, fetch, sound } = page();
  expect(fetch).not.toHaveBeenCalled();
  expect(sound.time()).toBeNull();
  sound.want(6);
  expect(await sound.toggle()).toBe(true);
  vi.advanceTimersToNextTimer();
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/stems/stems.json', ...LAYERS.map(l => '/stems/' + l + '.mp3')]);
  expect(ctx.sources).toHaveLength(5);
  for (const [index, source] of ctx.sources.entries()) {
    expect(source).toMatchObject({ loop: true, loopStart: 0.2, loopEnd: 16.2 });
    expect(source.start).toHaveBeenCalledExactlyOnceWith(1.1, 0.2);
    expect(new Uint8Array(source.buffer)[0]).toBe(index);
  }
  expect(sound.latency()).toBe(10);
  expect(sound.level('keys')).toBe(0.5);
  expect(await sound.toggle()).toBe(false);
  expect(sound.time()).toBeNull();
  expect(sound.level('keys')).toBe(0);
  expect(await sound.toggle()).toBe(true);
  ctx.currentTime = 2.6;
  expect(sound.time()).toBeCloseTo(1.5);
  expect(ctx.sources).toHaveLength(5);
  sound.solo('keys');
  for (const [index, layer] of LAYERS.entries()) {
    expect(ctx.sources[index]!.fader.gain.setTargetAtTime).toHaveBeenLastCalledWith(layer === 'keys' ? 1 : 0, 2.6, 0.03);
  }
  sound.solo(null);
  const send = ctx.gains.find(gain => gain.outputs.includes(ctx.verb))!;
  for (const [index, layer] of LAYERS.entries()) {
    const fader = ctx.sources[index]!.fader;
    expect(fader.outputs.includes(send)).toBe(!['bass', 'drums'].includes(layer));
    expect(fader.gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 2.6, 0.012);
  }
  sound.setSend(0.5);
  sound.setSend(0.5);
  expect(send.gain.setTargetAtTime).toHaveBeenCalledExactlyOnceWith(0.45, 2.6, 0.08);
  sound.dispose();
  expect(vi.getTimerCount()).toBe(0);
  expect(ctx.close).toHaveBeenCalledOnce();
});

it('accents the engine downbeat and stops metronome scheduling when the queued scene lands', async () => {
  const { sound, ctx } = page();
  sound.want(5);
  await sound.toggle();
  vi.advanceTimersToNextTimer();
  expect(sound.active).toBe(5);
  expect(ctx.clicks).toHaveLength(1);
  expect(ctx.clicks[0]!.frequency.value).toBe(1760);
  expect(ctx.clicks[0]!.start).toHaveBeenCalledWith(1.1);
  expect(ctx.clicks[0]!.fader.gain.setValueAtTime).toHaveBeenCalledWith(0.22, 1.1);
  sound.want(2);
  ctx.currentTime = 1.51;
  vi.advanceTimersToNextTimer();
  expect(sound.active).toBe(5);
  expect(ctx.clicks[1]!.frequency.value).toBe(1320);
  expect(ctx.clicks[1]!.fader.gain.setValueAtTime).toHaveBeenCalledWith(0.13, 1.6);
  expect(ctx.clicks[1]!.fader.gain.exponentialRampToValueAtTime).toHaveBeenCalledWith(0.0001, 1.6 + 0.05);
  expect(ctx.clicks[1]!.stop).toHaveBeenCalledWith(1.6 + 0.06);
  ctx.currentTime = 3.04;
  vi.advanceTimersToNextTimer();
  expect(sound.active).toBe(2);
  expect(ctx.sources[0]!.fader.gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 3.1, 0.012);
  expect(ctx.sources[3]!.fader.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 3.1, 0.012);
  expect(ctx.clicks).toHaveLength(2);
  sound.dispose();
});
