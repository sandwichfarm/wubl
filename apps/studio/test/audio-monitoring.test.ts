import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReportEntry } from '@wubl/protocol';
import { BLOCK, SAMPLE_RATE } from '../src/audio/backend.ts';
import { inputProblem } from '../src/audio/input-problem.ts';
import { diagnose, LevelWindow, type ChainLevels } from '../src/audio/levels.ts';
import { appendListenBlock, type ListeningWindow } from '../src/audio/listen-window.ts';
import { Calibration, LoadGovernor } from '../src/audio/load.ts';
import { countKinds, PerformanceLog, placeByBars, summariseInferred } from '../src/audio/reports.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('device calibration and bounded load history', () => {
  it('reuses a matching calibration and preserves it when a forced rerun returns invalid timings', () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { hardwareConcurrency: 4, userAgent: 'test' });
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });
    const finish = vi.fn();
    const stop = vi.fn();
    let poly = 0.25;
    vi.stubGlobal('Worker', class {
      terminate = stop;
      onmessage?: (message: { data: { poly: number; transport: number } }) => void;
      postMessage() { this.onmessage?.({ data: { poly, transport: 0.04 } }); }
    });
    new Calibration().run(SAMPLE_RATE, BLOCK);
    const calibration = new Calibration();
    calibration.run(SAMPLE_RATE, BLOCK, false, finish);
    expect(calibration.reference).toEqual({ poly: 0.25, transport: 0.04 });
    expect(stop).toHaveBeenCalledOnce();
    poly = NaN;
    calibration.run(SAMPLE_RATE, BLOCK, true, finish);
    expect(finish.mock.calls).toEqual([['ready'], ['unavailable']]);
    expect(stop).toHaveBeenCalledTimes(2);
    expect(calibration.reference.poly).toBe(0.25);
    const restored = new Calibration();
    restored.run(SAMPLE_RATE, BLOCK);
    expect(restored.state).toBe('ready');
    expect(restored.reference.poly).toBe(0.25);
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('uses the real reference worker and reports per-iteration DSP and transport timings', async () => {
    type Request = { data: { sampleRate: number; frames: number } };
    const scope = { onmessage: undefined as ((event: Request) => void) | undefined, postMessage: vi.fn() };
    vi.stubGlobal('self', scope);
    await import('../src/audio/calibration.worker.ts');
    // A deterministic clock advances 70 ms on each observation. The 120 ms
    // poly pass needs two batches of eight. Each short pass needs one.
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now += 70);
    const clone = vi.spyOn(globalThis, 'structuredClone');
    scope.onmessage!({ data: { sampleRate: SAMPLE_RATE, frames: BLOCK } });
    expect(scope.postMessage).toHaveBeenCalledExactlyOnceWith({ poly: 210 / 16, transport: 140 / 8 });
    expect(clone).toHaveBeenCalledTimes(16);
    for (const [, options] of clone.mock.calls) {
      const buffer = options?.transfer?.[0];
      expect(buffer).toBeInstanceOf(ArrayBuffer);
      expect((buffer as ArrayBuffer).byteLength).toBe(0);
    }
  });

  it('invalidates an old clone calibration and refuses to share route-specific measurements', () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { hardwareConcurrency: 8, userAgent: 'test' });
    const measurement = { poly: 0.25, transport: 0.04 };
    let saved = JSON.stringify({ measurement, at: Date.now(), fingerprint: `poly4-v4/${SAMPLE_RATE}/${BLOCK}/8/test` });
    vi.stubGlobal('localStorage', {
      getItem: () => saved,
      setItem: (_key: string, value: string) => { saved = value; },
    });
    const launched = vi.fn();
    vi.stubGlobal('Worker', class {
      onmessage?: (event: { data: typeof measurement }) => void;
      postMessage() { launched(); this.onmessage?.({ data: measurement }); }
      terminate() {}
    });
    for (const route of ['web/page/studio', 'web/page/studio', 'native/worker/sink']) {
      new Calibration().run(SAMPLE_RATE, BLOCK, false, undefined, route);
      expect(JSON.parse(saved).fingerprint).toContain(route);
    }
    expect(launched).toHaveBeenCalledTimes(2);
  });

  it('terminates a worker that rejects its first message and ignores a late result', () => {
    vi.useFakeTimers();
    vi.stubGlobal('localStorage', { getItem: () => null });
    const stopped = vi.fn();
    const update = vi.fn();
    let late!: () => void;
    vi.stubGlobal('Worker', class {
      terminate = stopped;
      onmessage?: (message: { data: { poly: number; transport: number } }) => void;
      onerror?: () => void;
      postMessage() {
        late = () => {
          this.onmessage?.({ data: { poly: 0.9, transport: 0.2 } });
          this.onerror?.();
        };
        throw new DOMException('Worker closed', 'InvalidStateError');
      }
    });
    const calibration = new Calibration();
    const previous = calibration.reference;
    calibration.run(SAMPLE_RATE, BLOCK, true, update);
    late();
    vi.advanceTimersByTime(6000);
    expect(stopped).toHaveBeenCalledOnce();
    expect(update).toHaveBeenCalledExactlyOnceWith('unavailable');
    expect(calibration.reference).toBe(previous);
  });

  it('evicts the oldest pending measurement only on a new frame and recovers on a complete delivery', () => {
    const load = new LoadGovernor(SAMPLE_RATE, BLOCK, 4);
    const settings = { horizon: 40, locked: false, buffer: 128, xruns: 0 };
    for (let i = 0; i < 256; i++) load.begin(i * BLOCK, 1, 1);
    load.begin(BLOCK, 2, 2);
    load.update(3, settings, []);
    expect(load.report.stalled).toBe(false);
    load.begin(256 * BLOCK, 4, 1);
    expect(load.inFlightSince(0)).toBe(256);
    expect(load.inFlightSince(BLOCK)).toBe(256);
    load.delivered(0, 5);
    load.delivered(BLOCK, 6);
    load.update(7, settings, []);
    expect(load.report).toMatchObject({ stalled: true, load: 1, replyP99: 0 });
    load.delivered(BLOCK, 8);
    load.update(9, settings, []);
    expect(load.report).toMatchObject({ stalled: false, replyP99: 6 });
    expect(load.inFlightSince(BLOCK)).toBe(255);
  });

  it('lowers display work under moderate load and uses the default-tier cost only for projections', () => {
    const governor = new LoadGovernor(SAMPLE_RATE, BLOCK, 8);
    const settings = { horizon: 40, locked: false, buffer: 128, xruns: 0, playing: true };
    governor.calibration.state = 'ready';
    governor.mainThreadBusy(8, BLOCK, 100);
    governor.update(100, settings, [{ track: 0, kind: 'piano', ms: 1, defaultMs: 3, reduced: false }]);
    expect(governor.report).toMatchObject({ fps: 30, load: 0.75, tracks: [{ track: 0, ms: 1 }] });
    expect(governor.projectedLoadBasis('piano')).toBe('measured-kind');
    expect(governor.projectedLoad('piano')).toBeGreaterThan(governor.projectedLoad('other'));
    governor.update(350, settings, []);
    expect(governor.report.fps).toBe(30);
  });
});

describe('audio-clocked listening windows', () => {
  function recording() {
    const finish = vi.fn();
    const songTickAtFrame = vi.fn((frame: number) => frame / 4);
    const capture: ListeningWindow = {
      id: 2, frame: null, track: 0, start: 0, missingFrames: 0, received: 0, songTick: null,
      allowGaps: true, pcm: new Float32Array(2 * (BLOCK + 17)), gains: new Map(), finish,
    };
    const routing = { rings: Float32Array.of(0.5, 0.25), sends: new Float32Array(0) };
    function append(frame: number, missingFrames?: number, samples = 2 * BLOCK) {
      appendListenBlock(capture, {
        t: 'listen', id: 2, frame, data: new Float32Array(samples).fill(1), missingFrames, raw: true,
      }, { songTickAtFrame }, routing);
    }
    return { capture, finish, append, songTickAtFrame };
  }

  it.each([-1, 0.5, NaN, BLOCK + 1])('rejects invalid missing-frame counts (%s) before setting the song position', bad => {
    const { capture, finish, append, songTickAtFrame } = recording();
    append(BLOCK, bad);
    expect(finish).toHaveBeenCalledWith(expect.stringContaining('invalid coverage'));
    expect(songTickAtFrame).not.toHaveBeenCalled();
    expect(capture.received).toBe(0);
    expect(capture.pcm.every(x => x === 0)).toBe(true);
  });

  it.each([[3 * BLOCK, 2 * BLOCK], [2 * BLOCK, 2 * BLOCK - 1]])(
    'rejects discontinuity or a truncated stereo packet at %d with %d samples', (frame, length) => {
      const { capture, finish, append } = recording();
      append(BLOCK);
      append(frame, 0, length);
      expect(finish).toHaveBeenCalledWith(expect.stringContaining('stream was interrupted'));
      expect(capture.received).toBe(BLOCK);
      expect(capture.pcm.slice(-34).every(sample => sample === 0)).toBe(true);
    },
  );

  it('uses block-length gain ramps for short tails and counts only requested missing frames', () => {
    const { capture, finish, append } = recording();
    capture.gains.set(BLOCK, [0.25, 1, 0.75, 0.5]);
    capture.gains.set(2 * BLOCK, [0, 1, 1, 0]);
    append(BLOCK, 3);
    expect(capture.songTick).toBe(128);
    expect(capture.pcm[0]).toBe(0.25);
    expect(capture.pcm[2 * (BLOCK - 1)]).toBe(0.75 - 0.5 / BLOCK);
    expect([...capture.gains.keys()]).toEqual([2 * BLOCK]);
    append(2 * BLOCK, BLOCK);
    expect(capture.pcm.slice(-2)).toEqual(Float32Array.of(16 / BLOCK, 1 - 16 / BLOCK));
    expect(capture.missingFrames).toBe(20);
    expect(capture.gains.size).toBe(0);
    expect(finish).toHaveBeenCalledExactlyOnceWith();
  });

  it('keeps strict windows silent if a requested frame is missing', () => {
    const { capture, finish, append } = recording();
    capture.allowGaps = false;
    append(BLOCK, 1);
    expect(finish).toHaveBeenCalledWith(expect.stringContaining('missing block'));
    expect(capture.received).toBe(0);
  });

  it('copies a clipped master tail without applying the strip gains again', () => {
    const { capture, finish, append } = recording();
    capture.track = null;
    append(BLOCK);
    append(2 * BLOCK);
    expect(capture.pcm.length).toBe((BLOCK + 17) * 2);
    expect(capture.pcm.every(sample => sample === 1)).toBe(true);
    expect(finish).toHaveBeenCalledExactlyOnceWith();
  });
});

it('stops collecting chain peaks at the deadline but lets delayed strip meters catch up', () => {
  const view = new LevelWindow();
  for (const amplitude of [0.125, -0.75, 0.25]) {
    const audio = Float32Array.of(amplitude, 0);
    view.input(2, audio);
    view.output(2, Float32Array.of(0, amplitude / 2));
    view.noteOns(2, 1);
  }
  view.noteOns(2, 0);
  view.chainsDone = true;
  view.input(2, Float32Array.of(1, 1));
  view.output(2, Float32Array.of(1, 1));
  view.noteOns(2, 3);
  view.meters([0, 0, 0.25], [0.25, 0]);
  expect(view.inputs.get(2)).toBe(0.75);
  expect(view.outputs.get(2)).toBe(0.375);
  expect(view.notes.get(2)).toBe(3);
  expect(view.strips[2]).toBe(0.25);
});

it('preserves independent module report counts until the selected instance or entire run is cleared', () => {
  const changed = vi.fn();
  const log = new PerformanceLog(changed);
  const entries: ReportEntry[] = [
    { kind: 'inferred', detail: 'articulation' },
    { kind: 'adjusted', detail: 'timing' },
    { kind: 'adjusted', detail: 'velocity' },
    { kind: 'limited', detail: 'voice limit' },
  ];
  const counts = countKinds(entries);
  expect(counts).toEqual({ inferred: 1, adjusted: 2, infeasible: 0, limited: 1 });
  log.add('keys', 0, 'play', entries, counts);
  log.add('lead', 1, 'check', [], countKinds([]));
  log.prune(new Set(['keys', 'lead']));
  expect(log.seq).toBe(2);
  log.clear('lead');
  expect(log.get('keys')?.summary).toEqual(counts);
  expect(log.get('lead')).toBeUndefined();
  log.clear();
  expect(log.get('keys')).toBeUndefined();
  expect(log.seq).toBe(4);
  expect(changed).toHaveBeenCalledTimes(4);
});

it('orders tied inference counts deterministically and keeps existing positions without a complete bar', () => {
  const entries = ['legato', 'accent', 'tap'].map((detail): ReportEntry => ({
    kind: 'inferred', detail, frame: 17, bar: 2, beat: 1.5,
  }));
  expect(summariseInferred(entries, 2)).toEqual({
    count: 3, most: [{ detail: 'accent', count: 1 }, { detail: 'legato', count: 1 }],
  });
  const positioned = placeByBars(entries, [0], 5);
  expect(positioned).toEqual(entries);
  expect(positioned).not.toBe(entries);
});

it('distinguishes an empty strip, a stopped effect, and a quiet chain with cumulative attenuation', () => {
  const base: ChainLevels = { stages: [], pre_fader_db: null, post_fader_db: null };
  const keys = { chain: 0, title: 'Keys', db: null, running: true };
  expect(diagnose(base, true)).toContain('no instrument');
  expect(diagnose({ ...base, stages: [{ ...keys, running: false }] }, true)).toContain('stopped');
  expect(diagnose({ ...base, stages: [keys] }, true)).toContain('no notes');
  expect(diagnose({ ...base, notes: 1, stages: [keys] }, true)).toContain('1 note reached Keys');
  const source = { ...keys, db: -9 };
  const bypass = { ...source, chain: 1, title: 'Gate', running: false };
  expect(diagnose({ ...base, stages: [source, bypass] }, true)).toContain('stopped and skipped');
  const stages = [source, { ...source, chain: 1, db: -23 }, { ...source, chain: 2, title: 'Delay', db: -43 }];
  expect(diagnose({ ...base, stages, post_fader_db: -43 }, true)).toContain('chain 2 (Delay)');
});

it.each([
  ['Macintosh Version/18.0 Safari/605.1.15', 'Safari'],
  ['Chrome/122 Safari/537.36 Edg/122', 'Edge'],
  ['Embedded/1.0', 'The browser'],
])('reports site refusal in %s without diagnosing missing hardware', (userAgent, browser) => {
  const problem = inputProblem('SecurityError', 'Permission denied', { native: false, userAgent });
  expect(problem.kind).toBe('blocked');
  expect(problem.body).toBe(`${browser} said no for this site.`);
  expect(problem.detail).toBe('SecurityError: Permission denied');
});

it('distinguishes a missing desktop input from an operating system refusal in another browser', () => {
  const host = { native: false, userAgent: 'Embedded/1.0' };
  expect(inputProblem('NotFoundError', 'No input', host).body).toContain('The browser found no microphone');
  expect(inputProblem('NotAllowedError', 'Denied by system', host)).toMatchObject({
    kind: 'system', title: 'THE SYSTEM BLOCKS THE MICROPHONE',
  });
  const gone = inputProblem('Error', 'The chosen input is not connected', { ...host, native: true });
  expect(gone.kind).toBe('missing');
  expect(gone.fix).toContain('pick another input');
});
