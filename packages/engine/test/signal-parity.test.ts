import { describe, expect, it } from 'vitest';
import {
  MASTER_RING, RING_RETURNS, RING_TRACKS, RINGS, clickFrames, clickSample, dbToGain, gainToDb,
  mixInto, mixRamp, peakOf, routingGains, stripGains, type RoutedStrip,
} from '../src/mix.ts';
import {
  Biquad, DelayBank, DelayLine, StripBank, StripDsp, applyWidth, normalHpf, normalLpf, normalWidth,
  slotActive, stripActive,
} from '../src/strip.ts';
import { slotInput, slotOutput } from '../src/slot.ts';
import { DelayLine as RustDelay, GainMatrix, SignalBlock, SlotMode, plannerMemory, signal_memory } from '../src/generated/engine.js';

// Float32Array write boundaries captured from the pre-port engine at 7023da4.
// The two extra samples of input sit outside most requested spans.
const input = Float32Array.of(0.1, -0.37, 0.72, -0.34, -0.99, 0.53, 0.215, 0.673, 0, 1.9);
const effect = Float32Array.of(-0.5, 0.9, 0.51, 0.3, -1.8, 0.53, 1.125, 0.111);
const unity: RoutedStrip = { volume: 0, pan: 0, solo: false, mute: false };

function bits(pcm: Float32Array): number[] {
  return [...new Uint32Array(pcm.buffer, pcm.byteOffset, pcm.length)];
}

describe('channel and send parity', () => {
  it('keeps the scalar conversion floors, solo selection and pan limits', () => {
    expect(dbToGain(-70)).toBe(0);
    expect(dbToGain(-6.07)).toBe(Math.pow(10, -6.07 / 20));
    expect(gainToDb(1e-6)).toBe(-120);
    expect(gainToDb(0.0025)).toBe(20 * Math.log10(0.0025));
    const solo = { ...unity, solo: true, pan: -1.9 };
    expect(stripGains([unity, solo, { ...solo, mute: true }])).toEqual(Float32Array.of(0, 0, 1, 0, 0, 0));
    expect(stripGains([])).toHaveLength(0);
  });

  it('bounds cycles and overflow solos while keeping the master at unity', () => {
    const tracks = Array.from({ length: RING_TRACKS }, () => unity);
    const solo = { ...unity, solo: true };
    const overflow = routingGains([...tracks, solo], []);
    expect(overflow.rings[0]).toBe(0);
    expect(overflow.rings.length).toBe(RINGS * 2);
    expect(overflow.rings.slice(MASTER_RING * 2)).toEqual(Float32Array.of(1, 1));
    const cycle = routingGains([{ ...solo, parent: 1 }, { ...unity, parent: 0 }, unity], []);
    expect(cycle.rings.slice(0, 6)).toEqual(Float32Array.of(1, 1, 1, 1, 0, 0));
    const returns = Array.from({ length: RING_RETURNS }, () => unity);
    const soloReturn = routingGains([unity], [...returns, solo]);
    expect(soloReturn.rings.slice(0, MASTER_RING * 2).every(g => g === 0)).toBe(true);
  });

  it('silences muted and disabled sends, even with malformed parent links', () => {
    const active = { db: 0 };
    const gains = routingGains([
      { ...unity, solo: true, parent: 0, sends: [{ db: -70 }, active] },
      { ...unity, parent: 2, sends: [active] },
      { ...unity, mute: true, sends: [active] },
    ], []);
    expect(gains.sends[0]).toBe(0);
    expect(gains.sends[1]).toBe(1);
    expect(gains.sends[RING_RETURNS]).toBe(0);
    expect(gains.sends[RING_RETURNS * 2]).toBe(0);
    expect(stripGains([{ ...unity, pan: NaN }])).toEqual(Float32Array.of(NaN, NaN));
  });

  it('keeps dense automation in doubles until each post-fader product is rounded', () => {
    const tracks = Array.from({ length: RING_TRACKS }, (_, i) => ({
      ...unity,
      volume: i === 1 ? -80 : -6.03 + i / 23,
      sends: Array.from({ length: RING_RETURNS }, (_, r) => ({
        db: r === 2 ? -70 : -3.7 - (i * RING_RETURNS + r) / 17,
        pre: r % 2 === 1,
      })),
    }));
    const returns = Array.from({ length: RING_RETURNS }, (_, i) => ({ ...unity, volume: -i / 9 }));
    const reference = () => Float32Array.from(tracks.flatMap(track => {
      const gain = track.volume <= -70 ? 0 : Math.pow(10, track.volume / 20);
      return track.sends.map(({ db, pre }) => db <= -70 ? 0 : Math.pow(10, db / 20) * (pre ? 1 : gain));
    }));
    const first = routingGains(tracks, returns);
    expect(first.sends).toEqual(reference());
    expect(first.rings[2 * (RING_TRACKS + 3)]).toBe(Math.fround(Math.pow(10, returns[3]!.volume / 20)));
    expect(routingGains(tracks, returns)).toEqual(first);
    signal_memory().grow(1);
    tracks[0]!.sends[0]!.db -= 0.015;
    tracks[1]!.volume = -16.9;
    expect(routingGains(tracks, returns).sends).toEqual(reference());
  });

  it('makes each output separately transferable and refreshes views after memory growth', () => {
    const track = { ...unity, volume: -20, sends: [null, { db: -20 }, { db: -20, pre: true }] };
    const first = routingGains([track], [unity]);
    const rings = structuredClone(first.rings, { transfer: [first.rings.buffer] });
    expect(first.sends.slice(0, 3)).toEqual(Float32Array.of(0, 0.01, 0.1));
    const before = slotInput(input, 4, 'mid');
    expect(plannerMemory()).toBe(signal_memory());
    plannerMemory().grow(1);
    expect(slotInput(input, 4, 'mid')).toEqual(before);
    const next = routingGains([track], [unity]);
    expect(next.rings).toEqual(rings);
    expect(next.sends).toEqual(first.sends);
    routingGains([], []);
    expect(next.rings[0]).toBe(Math.fround(0.1));
    expect(next.sends[1]).toBe(Math.fround(0.01));
  });
});

describe('mix spans', () => {
  it('writes only the requested span and measures the unrounded peak', () => {
    const dst = input.slice();
    const peak = mixRamp(dst, 1, effect, 0, 3, -0.25, 0.875, 0.33, -0.77);
    expect(peak).toBe(0.7874999791383743);
    expect(bits(dst)).toEqual([
      1036831949, 3200086180, 1062752748, 1055203000, 3212995409,
      1059112091, 3170759601, 1057896023, 0, 1072902963,
    ]);
    expect(peakOf(effect, 1, 2, 0.13, 0.29)).toBe(Math.abs(effect[4]! * 0.13));
    expect(peakOf(effect, 0, 0, 1, 1)).toBe(0);
    expect(mixInto(dst, 0, input, 0, 0, 1, 1)).toBe(0);
  });

  it('reads previously written samples for overlapping views', () => {
    const pcm = input.slice();
    expect(mixInto(pcm, 1, pcm, 0, 4, 0.63, -0.72)).toBe(0.49329003274440764);
    expect(bits(pcm)).toEqual([
      1036831949, 3200086180, 1061712561, 3180772249, 3204337861,
      1058356982, 3184037401, 1048684910, 3179066123, 1071373410,
    ]);
    const shifted = input.slice();
    expect(mixRamp(shifted.subarray(1), 0, shifted, 0, 4, 0, 1, 1, 2)).toBe(1.1777499616146088);
    expect(bits(shifted)).toEqual([
      1036831949, 3200086180, 1051931444, 3196143534, 3216318136,
      3191194256, 1065437102, 1068964512, 1066844291, 1072902963,
    ]);
  });

  it('preserves typed-array behavior outside either view', () => {
    const dst = Float32Array.of(1, 2, 3, 4);
    expect(mixInto(dst, -1, Float32Array.of(1, 2, 3, 4), 0, 3, 1, 1)).toBe(4);
    expect(dst).toEqual(Float32Array.of(4, 6, NaN, NaN));
    expect(peakOf(input, 20, 1, 1, 1)).toBe(0);
    const untouched = input.slice();
    mixInto(untouched, 20, effect, 0, 1, 1, 1);
    expect(untouched).toEqual(input);
    mixInto(untouched.subarray(1), -5, untouched, -5, 2, 1, 1);
    expect(untouched).toEqual(input);
  });

  it('matches the 25 ms click and both envelope variants', () => {
    expect(clickFrames(44100)).toBe(1103);
    expect(clickFrames(-20)).toBe(-0);
    expect(clickFrames(Infinity)).toBe(Infinity);
    expect(clickFrames(2 ** 34)).toBe(Math.round(2 ** 34 * 0.025));
    expect(clickSample(-1, false, 48000)).toBe(0);
    expect(clickSample(1200, true, 48000)).toBe(0);
    expect(clickSample(2, false, NaN)).toBeNaN();
    expect(clickSample(-1, false, NaN)).toBe(0);
    for (const [hz, level] of [[1320, 0.32], [1760, 0.5]] as const) {
      const sample = Math.sin((2 * Math.PI * hz * 171) / 48000) * Math.exp(-171 / (48000 * 0.0035));
      expect(clickSample(171, hz === 1760, 48000)).toBe(sample * level);
    }
  });
});

describe('channel history and slot identity', () => {
  it('zero-pads a short width-only copy while filters retain direct sample reads', () => {
    const short = Float32Array.of(0.5);
    const dsp = new StripDsp(48000);
    expect(dsp.process(short, 0, 2, { width: 0 })).toEqual(Float32Array.of(0.25, 0.25, 0, 0));
    expect(dsp.process(short, 2, 2, { hpf: 80 })[1]).toBeNaN();
    expect(dsp.process(short, 4, 2, { lpf: 1000 })[1]).toBeNaN();
  });

  it('ignores malformed controls without coercion', () => {
    for (const v of ['110', null, {}, NaN, Infinity]) {
      expect(normalHpf(v)).toBeUndefined();
      expect(normalLpf(v)).toBeUndefined();
      expect(normalWidth(v)).toBeUndefined();
    }
    expect(normalHpf(100000)).toBe(20000);
    expect(normalLpf(10)).toBe(20);
    expect(normalWidth(-0)).toBe(0);
    expect(stripActive(undefined)).toBe(false);
    expect(stripActive({ hpf: 0, lpf: 20000, width: 1 })).toBe(false);
    expect(stripActive({ hpf: 20 })).toBe(true);
    expect(stripActive({ width: 0 })).toBe(true);
  });

  it('keeps filter state on retune and resets both stages on a seek', () => {
    const dsp = new StripDsp(48000);
    const start = 2 ** 34;
    const tone = { hpf: 113, lpf: 4271, width: 1.75 };
    const first = dsp.process(input, start, 4, tone);
    expect(bits(first)).toEqual([
      1014495206, 3170183629, 1038152491, 3188445131, 1043774086, 3192872455, 1030987089, 3177939151,
    ]);
    const next = dsp.process(effect, start + 4, 4, { hpf: 795, lpf: 8140, width: 0.33 });
    expect(bits(next)).toEqual([
      1012000304, 1040574367, 1033790664, 1049623550, 1006921886, 1047524409, 3188615239, 1032161290,
    ]);
    expect(dsp.process(input, start, 4, tone)).toEqual(first);
    expect(dsp.process(input, start + 4, 4, undefined)).toBe(input);
    expect(dsp.process(input, start + 8, 4, tone)).toEqual(first);
  });

  it('supports separate and in-place filter destinations and leaves tails alone', () => {
    const dsp = new Biquad('lowpass', 700, 44100);
    const dst = input.slice(), inplace = input.slice();
    dsp.process(input, dst, 4);
    dsp.reset();
    dsp.set(700);
    dsp.process(inplace, inplace, 4);
    expect(inplace).toEqual(dst);
    expect(dst.slice(8)).toEqual(input.slice(8));
    applyWidth(dst, 4, 0);
    expect(dst[0]).toBe(dst[1]);
    expect(dst.slice(8)).toEqual(input.slice(8));
    applyWidth(inplace, 4, 1);
    applyWidth(inplace, 0, 0);
    expect(inplace[0]).not.toBe(inplace[1]);
  });

  it('clears residual filter memory after a silent tail or an explicit reset', () => {
    const filter = new Biquad('highpass', 2400, 48000);
    const impulse = new Float32Array(4096);
    impulse[0] = 1;
    filter.process(impulse, impulse, 2048);
    const tail = new Float32Array(4);
    filter.process(tail, tail, 2);
    expect(tail.every(value => value === 0)).toBe(true);
    filter.set(NaN);
    filter.process(input, tail, 2);
    expect(tail.every(Number.isNaN)).toBe(true);
    filter.set(2400);
    filter.reset();
    filter.process(input, tail, 2);
    expect(tail.every(Number.isFinite)).toBe(true);
  });

  it('reads any earlier filter writes visible to an offset source view', () => {
    for (const lag of [1, 2]) {
      const actual = input.slice(), expected = input.slice();
      const reference = new Biquad('lowpass', 750, 48000);
      for (let i = 0; i < 8; i += 2) {
        reference.process(expected.slice(i, i + 2), expected.subarray(i + lag), 1);
      }
      new Biquad('lowpass', 750, 48000).process(actual, actual.subarray(lag), 4);
      expect(actual).toEqual(expected);
    }
    const disjoint = input.slice();
    new Biquad('highpass', 1000, 48000).process(disjoint, disjoint.subarray(6), 2);
    expect(disjoint.slice(0, 6)).toEqual(input.slice(0, 6));
  });

  it('releases bypassed and cleared strip states', () => {
    const bank = new StripBank(48000);
    expect(bank.process('x', 0, input, 4, {})).toBe(input);
    const tone = { lpf: 1000 };
    const first = bank.process('x', 0, input, 4, tone);
    expect(bank.process('x', 4, input, 4, tone)).not.toEqual(first);
    expect(bank.process('x', 8, input, 4, undefined)).toBe(input);
    expect(bank.size).toBe(0);
    expect(bank.process('x', 12, input, 4, tone)).toEqual(first);
    expect(bank.size).toBe(1);
    bank.clear();
    expect(bank.size).toBe(0);
  });

  it('feeds missing blocks as silence and drops history on a delay change', () => {
    const line = new DelayLine(2);
    expect(line.frames).toBe(2);
    expect(line.next).toBeNaN();
    expect(line.process(input, 1)).toEqual(Float32Array.of(0, 0));
    expect(line.process(null, 4)).toEqual(Float32Array.of(0, 0, 0.1, -0.37, 0, 0, 0, 0));
    const bank = new DelayBank();
    expect(bank.process('x', 0, null, 2, 0)).toBeNull();
    bank.process('x', 0, input, 1, 2);
    expect(bank.process('x', 1, null, 2, 2)).toEqual(Float32Array.of(0, 0, 0.1, -0.37));
    expect(bank.process('x', 3, input, 1, 1)).toEqual(Float32Array.of(0, 0));
    expect(bank.process('x', 4, input, 1, 0)).toBe(input);
    expect(bank.size).toBe(0);
    bank.process('x', 5, input, 1, 1);
    bank.clear();
    expect(bank.size).toBe(0);
  });

  it('rounds the decoded mid or side before dry/wet blending', () => {
    expect(bits(slotOutput(effect, input, 4, 'mid', 0.68))).toEqual([
      1051186535, 3188825313, 1063108425, 3192288131, 3215063200, 1048730350, 1051371755, 1061852146,
    ]);
    expect(bits(slotOutput(effect, input, 4, 'side', 0.275))).toEqual([
      1035540103, 3199763218, 1060078879, 3197926113, 3212092375, 1056817806, 1055217261, 1054953858,
    ]);
    expect(slotInput(input, 4, undefined)).toBe(input);
    expect(slotInput(input, 1, 'side')).toEqual(Float32Array.of(0.235, 0.235));
    expect(slotOutput(effect, input, 4, 'side', -1)).toBe(input);
    expect(slotOutput(effect, input, 4, undefined, Infinity)).toBe(effect);
    expect(slotOutput(effect, input, 4, undefined, 0.5)).not.toBe(effect);
    expect(slotActive('mid', 1)).toBe(true);
    expect(slotActive('side', 1)).toBe(true);
    expect(slotActive(undefined, 0.25)).toBe(true);
    expect(slotActive(undefined, NaN)).toBe(false);
    expect(() => slotInput(input, -1, 'mid')).toThrow(RangeError);
    expect(() => slotInput(input, 1.5, 'mid')).toThrow(RangeError);
  });
});

describe('bulk WebAssembly signal interface', () => {
  it('resets the peak when a changing gain ramp has no frames', () => {
    const block = new SignalBlock();
    try {
      const start = block.prepare(1);
      new Float32Array(signal_memory().buffer, start, 4).set([0, 0, 0.75, -0.5]);
      expect(block.mix(1, 1, 1, 1)).toBe(0.75);
      block.prepare(0);
      expect(block.mix(0, 0, 1, 1)).toBe(0);
      expect(block.peak(1, 1)).toBe(0);
      const resumed = block.prepare(1);
      expect(new Float32Array(signal_memory().buffer, resumed, 4)).toEqual(new Float32Array(4));
    } finally {
      block.free();
    }
  });

  it('treats a zero delay and stereo encoding as identities in the shared arena', () => {
    const block = new SignalBlock();
    const line = new RustDelay(0);
    try {
      const start = block.prepare(1);
      const frames = new Float32Array(signal_memory().buffer, start, 4);
      frames.set([0.75, -0.5, 1, 0.5]);
      block.delay(line, 0, false);
      block.width(1);
      block.encode(SlotMode.Stereo);
      expect(frames.slice(0, 2)).toEqual(Float32Array.of(0.75, -0.5));
      block.blend(SlotMode.Mid, NaN);
      expect(frames.slice(0, 2)).toEqual(Float32Array.of(0.375, -0.125));
      block.blend(SlotMode.Side, 0);
      expect(frames.slice(0, 2)).toEqual(Float32Array.of(1, 0.5));
    } finally {
      block.free();
      line.free();
    }
  });

  it('ignores stale sends whose source no longer has a track row', () => {
    const matrix = new GainMatrix();
    try {
      const count = 5 + (1 + RING_RETURNS) * RING_RETURNS;
      const start = matrix.prepare(count);
      const controls = new Float64Array(signal_memory().buffer, start, count);
      controls.set([0, 0, 0, 0, -1]);
      for (let row = 0; row < RING_RETURNS; row++) {
        controls[5 + row * (1 + RING_RETURNS)] = (RING_TRACKS + row) << RING_RETURNS;
      }
      matrix.compute(count, 1, 0);
      const sends = new Float32Array(signal_memory().buffer, matrix.sends_ptr(), RING_RETURNS * RING_TRACKS);
      expect(sends.every(value => value === 0)).toBe(true);
    } finally {
      matrix.free();
    }
  });
});
