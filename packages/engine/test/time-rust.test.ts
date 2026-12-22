import { describe, expect, it } from 'vitest';
import { MeterGrid } from '../src/generated/engine.js';
import {
  PPQ, TICKS_PER_BAR, TICKS_PER_STEP, firstTickAtOrAfter, formatPosition, frameAt,
  framesPerTick, quantizeUp, swingTick, tickAt,
} from '../src/time.ts';
import {
  MeterMap, commonMeter, meterBar, meterBeat, meterGroups, meterMap, normalizeMeter,
  validMeter, type MeterPoint,
} from '../src/meter.ts';
import { compileTempo, nextTempoStep, songFrame, tempoAt } from '../src/tempo.ts';

describe('the browser clock and native planner agree', () => {
  it('keeps full width frame anchors, fractional rates and the inverse correction at a step boundary', () => {
    // Measured with the original TypeScript engine at 7023da4.
    const seg = { tick0: 2_222_222, frame0: 90_123_456_789, bpm: 123.456 };
    expect(frameAt(seg, -1, 44_100)).toBe(90_073_843_954);
    expect(frameAt(seg, 8_735_139_922, 44_100)).toBe(285_092_550_317);
    const boundary = { tick0: -4_192_949, frame0: 234_940_599_800, bpm: 38.45 };
    expect(firstTickAtOrAfter(boundary, 235_290_147_425, 44_100)).toBe(683_280);
    expect(firstTickAtOrAfter({ tick0: 0, frame0: 0, bpm: 121 }, 24.5, 48_000)).toBe(2);
  });

  it('terminates at invalid clock rates and anchors too large to advance by one tick', () => {
    const seg = { tick0: 2 ** 54, frame0: 0, bpm: 120 };
    expect(firstTickAtOrAfter(seg, 25, 48000)).toBe(seg.tick0);
    expect(firstTickAtOrAfter(seg, 0, 48000)).toBe(seg.tick0);
    expect(firstTickAtOrAfter(seg, 25, 0)).toBe(Infinity);
    expect(firstTickAtOrAfter({ ...seg, bpm: 0 }, 25, 48000)).toBe(seg.tick0);
  });

  it('selects the same tick windows across randomized signed offsets and sample rates', () => {
    let seed = 0x291e0fc;
    function random(bound: number) {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      return seed % bound;
    }
    for (const rate of [1000, 44100, 48000, 88200, 96000, 192000]) {
      for (let i = 0; i < 256; i++) {
        const tick0 = random(20_000_000) - 10_000_000;
        const frame0 = random(4_000_000_000) * 100;
        const bpm = 20 + random(28_000) / 100;
        const seg = { tick0, frame0, bpm };
        const frame = frame0 + random(200_001) - 100_000;
        const first = firstTickAtOrAfter(seg, frame, rate);
        const at = (t: number) => frame0 + Math.floor(((t - tick0) * rate * 60) / (bpm * PPQ));
        expect(at(first - 1)).toBeLessThan(frame);
        expect(at(first)).toBeGreaterThanOrEqual(frame);
        expect(tickAt(seg, frame - 1, rate)).toBe(first - 1);
      }
    }
  });

  it('preserves the grid, signed zero, off-grid swing and transport formatting', () => {
    expect([PPQ, TICKS_PER_BAR, TICKS_PER_STEP]).toEqual([960, 3840, 240]);
    expect(framesPerTick(120, 48000)).toBe(25);
    expect(quantizeUp(-1, 240)).toBe(-0);
    expect(quantizeUp(-241, 240)).toBe(-240);
    expect(quantizeUp(43, 0)).toBe(43);
    expect(swingTick(240, 0)).toBe(240);
    expect(swingTick(240, 0.0125)).toBe(242);
    for (const t of [-240, 0, 239, 480, 720.5]) expect(swingTick(t, 1)).toBe(t);
    expect(formatPosition(-1)).toBe('001.1.1');
    expect(formatPosition(3839)).toBe('001.4.4');
    expect(formatPosition(3_840_000)).toBe('1001.1.1');
    expect(formatPosition(NaN)).toBe('NaN.NaN.NaN');
    expect(formatPosition(Infinity)).toBe('Infinity.NaN.NaN');
    expect(formatPosition(3.84e19)).toBe('10000000000000000.1.1');
    expect(formatPosition(3.84e24)).toBe('1e+21.1.1');
  });
});

describe('meter editing through the Wasm grid', () => {
  const odd = { bar: 3, beats: 7, unit: 8, groups: [2, 2, 3] } satisfies MeterPoint;
  const compound = { bar: 2, beats: 6, unit: 8 } satisfies MeterPoint;
  const edits = [{ ...odd, beats: 5, groups: [2, 3] }, compound, odd, { ...odd, groups: [] }];

  it('rejects malformed imported fields without coercion and keeps the last valid object for each bar', () => {
    for (const value of [
      null, { ...odd, bar: '3' }, { ...odd, beats: '7' }, { ...odd, unit: '8' },
      { ...odd, groups: null }, { ...odd, groups: ['2', 2, 3] }, { ...odd, groups: Array(33).fill(1) },
      { ...odd, groups: [0, 7] }, { ...odd, groups: [1.5, 2.5, 3] },
    ]) expect(validMeter(JSON.parse(JSON.stringify(value)))).toBe(false);
    expect(validMeter(odd)).toBe(true);
    expect(validMeter({ ...odd, bar: 0 })).toBe(false);
    expect(validMeter({ ...odd, beats: 33 })).toBe(false);
    expect(validMeter({ ...odd, groups: Array(8).fill(1) })).toBe(false);
    expect(normalizeMeter(undefined)).toEqual([]);
    expect(normalizeMeter([{ ...odd, groups: Array(33).fill(1) }])).toEqual([]);
    const sorted = normalizeMeter(edits);
    expect(sorted).toEqual([compound, odd]);
    expect(sorted[1]).toBe(odd);
    expect(meterGroups(odd)).toBe(odd.groups);
    expect(meterGroups(compound)).toEqual([3, 3]);
    expect(meterGroups({ beats: 3, unit: 8 })).toEqual([1, 1, 1]);
    expect(meterBeat(odd)).toBe(480);
    expect(meterBar(odd)).toBe(3360);
  });

  it('retains the segment objects and handles fractional bars, snapping and a missing first bar', () => {
    expect(meterMap([])).toBe(commonMeter);
    const map = meterMap(edits);
    expect(meterMap(edits)).toBe(map);
    expect(map.segments.map(m => m.tick)).toEqual([0, 3840, 6720]);
    expect(map.meter(6720)).toBe(map.segments[2]);
    expect(map.tick(3.5)).toBe(8400);
    expect(map.bar(8400)).toBe(3.5);
    expect(map.floor(8400)).toBe(6720);
    expect(map.snap(8400)).toBe(10080);
    expect(map.snap(8400, true)).toBe(8640);
    expect(map.snap(-1440, true)).toBe(-960);
    expect(map.snap(-1000, true)).toBe(-960);
    expect(map.position(7440)).toBe('003.2.2');
    expect([...map.pulses(3800, 6721)]).toEqual([
      { tick: 3840, accent: true }, { tick: 5280, accent: false }, { tick: 6720, accent: true },
    ]);
  });

  it('bounds invalid or unrepresentable pulse ranges at the Wasm boundary', () => {
    const grid = new MeterGrid([]);
    try {
      expect(grid.pulses(NaN, 1, 8)).toHaveLength(0);
      expect(grid.pulses(0, NaN, 8)).toHaveLength(0);
      expect(grid.pulses(1e25, Infinity, 8).length).toBeLessThanOrEqual(8);
    } finally {
      grid.free();
    }
  });

  it('resumes across bounded batches without losing the accent or including the right endpoint', () => {
    const map = new MeterMap([{ ...odd, bar: 1 }]);
    const beats = [...map.pulses(0, map.tick(129))];
    expect(beats).toHaveLength(128 * 3);
    for (let i = 0; i < beats.length; i++) {
      expect(beats[i]).toEqual({ tick: Math.floor(i / 3) * 3360 + (i % 3) * 960, accent: i % 3 === 0 });
    }
    expect(map.pulses(0.5, Infinity).next().value).toEqual({ tick: 960, accent: false });
    expect([...map.pulses(1, 1)]).toEqual([]);
    expect([...map.pulses(1, 960)]).toEqual([]);
  });
});

describe('compiled browser tempo timelines', () => {
  it('matches original ramp truncation, duplicate ticks, decimal rounding and export frames', () => {
    const steps = compileTempo([
      { tick: 1200, bpm: 400 }, { tick: 0, bpm: 123.4 }, { tick: 240, bpm: 122.99, ramp: 1300 },
      { tick: 1200, bpm: 15, ramp: 0 }, { tick: 1440, bpm: 300, ramp: 241 },
    ], 120);
    expect(steps.map(s => [s.tick, s.bpm])).toEqual([
      [0, 123.4], [240, 123.33], [480, 123.26], [720, 123.2], [960, 123.13],
      [1200, 300], [1200, 20], [1440, 160], [1680, 300],
    ]);
    expect(tempoAt(steps, 120, -1)).toBe(120);
    expect(tempoAt(steps, 120, 1200)).toBe(20);
    expect(nextTempoStep(steps, 1200)).toBe(1440);
    expect(nextTempoStep(steps, 1680)).toBe(Infinity);
    expect([0, 240, 480, 1200, 1440, 1680, 1900, 1_623_488]
      .map(t => songFrame(steps, 120, t, 44100, 777)))
      .toEqual([777, 6137, 11500, 27607, 60682, 64816, 66837, 14_965_177]);
  });

  it('matches an independently advanced sample clock through many overlapping ramps', () => {
    const source = Array.from({ length: 64 }, (_, i) => ({
      tick: (i * 17 % 64) * 960, bpm: 20 + (i * 29_237 % 28_000) / 100, ramp: i * 73 % 1493 + 1,
    }));
    const steps = compileTempo(source, 121.5);
    let seg = { tick0: 0, frame0: 10_000_000_000, bpm: 121.5 };
    for (const [i, step] of steps.entries()) {
      const frame = frameAt(seg, step.tick, 44100);
      expect(songFrame(steps, 121.5, step.tick, 44100, 10_000_000_000)).toBe(frame);
      expect(tempoAt(steps, 121.5, step.tick)).toBe(step.bpm);
      expect(nextTempoStep(steps, step.tick)).toBe(steps[i + 1]?.tick ?? Infinity);
      if (step.bpm !== seg.bpm) seg = { tick0: step.tick, frame0: frame, bpm: step.bpm };
    }
  });

  it('reuses unchanged source maps while keeping output steps independent and refreshing edits', () => {
    const points = [{ tick: 0, bpm: 160, ramp: 480 }];
    const first = compileTempo(points, 120);
    const second = compileTempo(points, 120);
    expect(second).toEqual(first);
    expect(second).not.toBe(first);
    expect(second[0]).not.toBe(first[0]);
    first[0] = { tick: 10, bpm: 90 };
    expect(tempoAt(second, 120, 0)).toBe(140);
    expect(compileTempo(points, 80)[0]?.bpm).toBe(120);
    points[0]!.bpm = 140;
    expect(compileTempo(points, 80)[0]?.bpm).toBe(110);
    points[0]!.ramp = 240;
    expect(compileTempo(points, 80)).toEqual([{ tick: 0, bpm: 140 }]);
    points[0]!.tick = 1;
    expect(compileTempo(points, 80)[0]?.tick).toBe(1);
    points.push({ tick: 960, bpm: 100, ramp: 0 });
    expect(compileTempo(points, 80)).toHaveLength(2);
    const jump = [{ tick: 0, bpm: 120 }];
    expect(compileTempo(jump, 90)).toEqual(compileTempo(jump, 90));
  });

  it('honors mutable step arrays and caller-provided timelines between queries', () => {
    const steps = compileTempo([], 120);
    expect(tempoAt(steps, 120, 100)).toBe(120);
    expect(nextTempoStep(steps, 100)).toBe(Infinity);
    const frame = () => songFrame(steps, 120, 960, 48000, 0);
    expect(frame()).toBe(24000);
    expect(songFrame([{ tick: 1, bpm: 120 }], 120, 960, 48000, 0)).toBe(frame());
    steps.push({ tick: 480, bpm: 60 });
    expect(frame()).toBe(36000);
    steps[0] = { tick: 480, bpm: 240 };
    expect(frame()).toBe(18000);
    steps[0] = { tick: 240, bpm: 60 };
    expect(frame()).toBe(42000);
    steps[0] = { tick: 600, bpm: 60 };
    expect(nextTempoStep(steps, 480)).toBe(600);
    steps[0] = { tick: 200, bpm: 90 };
    expect(tempoAt(steps, 120, 480)).toBe(90);
    steps.push({ tick: 960, bpm: 120 });
    expect(nextTempoStep(steps, 480)).toBe(960);
    steps.pop();
    expect(frame()).toBe(30333);
    expect(tempoAt([{ tick: 100, bpm: 130 }], 120, 100)).toBe(130);
    const delayed = compileTempo([{ tick: 960, bpm: 140 }], 120);
    delayed[0] = { tick: 0, bpm: 100 };
    expect(tempoAt(delayed, 120, 480)).toBe(100);
  });
});
