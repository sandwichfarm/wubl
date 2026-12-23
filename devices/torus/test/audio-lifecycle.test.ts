import { afterEach, expect, it, vi } from 'vitest';
import { audioStagingFor, SpatialEngine } from '../src/instrument/audio.ts';

// A browser with restricted audio features. Only the public Web Audio boundary
// is simulated. The instrument builds, retunes and tears down its own graph.
function audioHost(hold: 'absent' | 'refused') {
  const restored: number[] = [];
  const targets: number[] = [];
  const closed = vi.fn();
  const stopped = vi.fn();
  const disconnected = vi.fn();
  const started = vi.fn();
  const param = () => ({
    value: 0,
    canceled: false,
    cancelAndHoldAtTime: hold === 'absent' ? undefined : () => { throw new Error('Unsupported hold'); },
    cancelScheduledValues() { this.canceled = true; },
    setValueAtTime(value: number) {
      if (this.canceled && value === this.value) restored.push(value);
      this.canceled = false;
      this.value = value;
    },
    setTargetAtTime(value: number) { targets.push(value); },
  });
  const node = () => ({ connect: vi.fn(), disconnect: disconnected });
  class Context {
    currentTime = 0;
    state = 'suspended';
    attempts = 0;
    constructor(public options: AudioContextOptions) {}
    get sampleRate() { return this.options.sampleRate; }
    async resume() {
      if (++this.attempts === 1) throw new Error('A user gesture is required');
      this.state = 'running';
    }
    close = closed;
    createGain = () => ({ ...node(), gain: param() });
    createBiquadFilter = () => ({ ...node(), gain: param(), frequency: param(), Q: param() });
    createDelay = () => ({ ...node(), delayTime: param() });
    createChannelMerger = node;
    createDynamicsCompressor = () => ({
      ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
    });
    createOscillator = () => ({
      ...node(), start: started, stop: stopped, setPeriodicWave: vi.fn(), frequency: param(), detune: param(),
    });
    createPeriodicWave = () => ({});
    createConvolver = node;
    createBuffer() { throw new Error('Insufficient memory for reverb'); }
    createAnalyser() { throw new Error('No spectrum available'); }
  }
  vi.stubGlobal('navigator', { maxTouchPoints: 0 });
  vi.stubGlobal('window', { webkitAudioContext: Context, innerWidth: 1180, innerHeight: 740, setTimeout, clearTimeout });
  return { restored, targets, closed, stopped, disconnected, started };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('rebuilds sounding voices on a quality change while respecting both mute controls', async () => {
  vi.useFakeTimers();
  const host = audioHost('absent');
  const engine = new SpatialEngine(vi.fn());
  await engine.unlock();
  await engine.unlock();
  expect(engine.isRunning()).toBe(true);
  const play = () => engine.sync([[60], [67]], [], ['glass', 'bell']);
  play();
  expect(host.started).toHaveBeenCalledTimes(2);
  engine.setSilenced(true);
  expect(host.targets.at(-1)).toBe(0);
  engine.setQuality(false);
  expect(host.stopped).toHaveBeenCalledTimes(2);
  play();
  expect(host.started).toHaveBeenCalledTimes(4);
  engine.setQuality(false);
  expect(host.stopped).toHaveBeenCalledTimes(2);
  engine.setMuted(true);
  engine.setSilenced(false);
  expect(host.targets.at(-1)).toBe(0);
  engine.setMuted(false);
  expect(host.targets.at(-1)).toBe(audioStagingFor(false, 'wide').masterGain);
  engine.dispose();
  await vi.runAllTimersAsync();
  expect(host.stopped).toHaveBeenCalledTimes(4);
});

it.each(['absent', 'refused'] as const)('retries audio and cancels stale swaps when parameter hold is %s', async hold => {
  vi.useFakeTimers();
  const host = audioHost(hold);
  const output = vi.fn();
  const engine = new SpatialEngine(output);
  const swapped = vi.fn();
  engine.fadeForPreset(() => swapped('initial'));
  expect(swapped).toHaveBeenCalledWith('initial');
  await engine.unlock();
  expect(engine.isRunning()).toBe(false);
  await engine.unlock();
  expect(engine.isRunning()).toBe(true);
  expect(output).toHaveBeenCalledTimes(1);
  expect(engine.sampleRate).toBe(48000);
  expect(engine.getSceneGain()).toBeLessThan(0.001);
  expect(host.targets).toContain(1);
  expect(engine.getSpectrum(new Uint8Array(512))).toBe(false);

  engine.sync([[60, 64, 67]], [{ x: 0, y: 1, z: 0 }], ['glass']);
  const before = host.targets.length;
  engine.setA4Hz(440);
  expect(host.targets.slice(before)).toEqual([
    expect.closeTo(261.626, 3), expect.closeTo(329.628, 3), expect.closeTo(391.995, 3),
  ]);
  expect(host.started).toHaveBeenCalledTimes(3);
  expect(host.stopped).not.toHaveBeenCalled();
  engine.fadeForPreset(() => swapped('superseded'));
  await vi.advanceTimersByTimeAsync(80);
  engine.fadeForPreset(() => swapped('latest'));
  await vi.advanceTimersByTimeAsync(150);
  expect(swapped).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(100);
  expect(swapped.mock.calls).toEqual([['initial'], ['latest']]);
  expect(host.stopped.mock.calls.length).toBe(host.started.mock.calls.length);
  expect(host.restored).toContain(0.0001);
  expect(host.targets.at(-1)).toBe(1);

  engine.sync([[72]], [{ x: 1, y: 0, z: 0 }], ['bell']);
  engine.fadeForPreset(() => swapped('stale'));
  engine.dispose();
  await vi.runAllTimersAsync();
  expect(swapped).toHaveBeenCalledTimes(2);
  expect(host.stopped.mock.calls.length).toBe(host.started.mock.calls.length);
  expect(host.disconnected).toHaveBeenCalled();
  expect(host.closed).toHaveBeenCalledTimes(1);
  expect(engine.ctx).toBeNull();
  expect(engine.sampleRate).toBe(0);
});
