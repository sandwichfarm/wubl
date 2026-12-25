import { expect, it } from 'vitest';
import {
  AcousticIdentity, Adsr, Allpass1, AllpassDelay, BreathPerformer, Convolver, Crossover, EnvelopeFollower,
  Grains, Ladder, Lfo, Noise, Osc, Pluck, SamplePlayer,
} from '../src/index.ts';

const rate = 48000;
const impulse = Array.from({ length:64 }, (_, i) => i === 0 ? 1 : 0);

it.each([
  { name:'ladder', create:() => new Ladder(rate) },
  { name:'all-pass', create:() => new Allpass1(rate, 1800) },
  { name:'diffuser', create:() => new AllpassDelay(7, 0.65) },
])('resets the $name without leaking a previous impulse into the next transport start', ({ create }) => {
  const filter = create();
  const response = impulse.map(x => filter.process(x));
  expect(response.some(x => Math.abs(x) > 0)).toBe(true);
  for (const x of [1, -0.25, 0.5]) filter.process(x);
  filter.reset();
  expect(impulse.map(x => filter.process(x))).toEqual(response);
});

it('clears both crossover bands and leaves the selected split frequency intact', () => {
  const filter = new Crossover(rate, 2700);
  const render = (value: number) => {
    filter.process(value);
    return [filter.low, filter.high];
  };
  const expected = impulse.map(render);
  render(1);
  filter.reset();
  expect(render(0)).toEqual([0, 0]);
  expect(impulse.map(render)).toEqual(expected);
});

it('clears a partial convolution block and every delayed partition without replacing the impulse', () => {
  const ir = new Float32Array(53);
  ir[0] = 1;
  ir[17] = -0.5;
  ir[52] = 0.25;
  const reverb = new Convolver(ir, 16);
  for (let i = 0; i < 29; i++) reverb.process(i === 0 || i === 27 ? 1 : 0);
  reverb.reset();
  const result = Array.from({ length:96 }, (_, i) => reverb.process(i === 0 ? 1 : 0));
  for (let i = 0; i < result.length; i++) {
    expect(result[i]).toBeCloseTo(ir[i - reverb.latency] ?? 0, 6);
  }
});

it.each([true, false])('forgets the previous level on reset with RMS mode %s', rms => {
  const follower = new EnvelopeFollower(rate, 0, 200, rms);
  expect(follower.next(-0.75)).toBe(0.75);
  expect(follower.next(0)).toBeGreaterThan(0.7);
  follower.reset();
  expect(follower.value).toBe(0);
  expect(follower.next(0)).toBe(0);
  expect(follower.next(-0.5)).toBe(0.5);
});

it('stops a looping stereo sample without discarding its buffer and restarts at a new position', () => {
  const player = new SamplePlayer(Float32Array.of(1, -1, 0.5, -0.5, 0.25, -0.25));
  player.loopStart = 0;
  player.loopEnd = 2;
  player.play(null);
  expect([...player.next()]).toEqual([1, -1]);
  player.stop();
  expect([...player.next()]).toEqual([0, 0]);
  expect(player.pos).toBe(1);
  player.play(null, 1, 1);
  expect([...player.next()]).toEqual([0.5, -0.5]);
  expect([...player.next()]).toEqual([1, -1]);
});

it('discards active grains and starts the next window immediately after reset', () => {
  const grains = new Grains(rate, new Float32Array(4096).fill(1), 2);
  grains.spray = grains.spread = 0;
  const onset = Array.from({ length:24 }, () => [...grains.next()]);
  expect(onset[0]).toEqual([0, 0]);
  expect(onset[1]![0]).toBeGreaterThan(0);
  grains.reset();
  expect(Array.from({ length:24 }, () => [...grains.next()])).toEqual(onset);
});

it('silences a ringing string across the full delay and permits a fresh pluck', () => {
  const string = new Pluck(rate);
  string.pluck(220);
  expect(Array.from({ length:64 }, () => string.next()).some(x => x !== 0)).toBe(true);
  string.reset();
  expect(Array.from({ length:500 }, () => string.next()).every(x => x === 0)).toBe(true);
  string.pluck(440);
  expect(Array.from({ length:64 }, () => string.next()).some(x => x !== 0)).toBe(true);
});

it('restores a voice envelope from its public times and matches every sample through release', () => {
  const source = new Adsr(rate);
  source.attack = 4 / rate;
  source.decay = 10 / rate;
  source.release = 8 / rate;
  const restored = new Adsr(rate);
  restored.attack = source.attack;
  restored.decay = source.decay;
  restored.release = source.release;
  const passage = (env: Adsr) => {
    env.gate(true);
    const attack = Array.from({ length:20 }, () => env.next());
    env.gate(false);
    return attack.concat(Array.from({ length:32 }, () => env.next()));
  };
  const expected = passage(source);
  expect(expected.slice(0, 4)).toEqual([0.25, 0.5, 0.75, 1]);
  expect(expected.at(-1)).toBe(0);
  expect(passage(restored)).toEqual(expected);
});

it('aligns triangle, saw, square and sine modulation at the midpoint and wrap', () => {
  const triangle = new Lfo(rate, 1), oscillator = new Osc();
  const saw = new Lfo(rate, 2), square = new Lfo(rate, 3), sine = new Lfo(rate);
  for (let i = 0; i < 10; i++) {
    const t = (i % 8) / 8;
    const expected = [-1, -0.5, 0, 0.5, 1, 0.5, 0, -0.5][i % 8];
    expect(triangle.next(rate / 8)).toBe(expected);
    expect(oscillator.nextStep(1 / 8, 2)).toBe(expected);
    expect(saw.next(rate / 8)).toBe(2 * t - 1);
    expect(square.next(rate / 8)).toBe(t < 0.5 ? 1 : -1);
    expect(sine.next(rate / 8)).toBeCloseTo(Math.sin(t * 2 * Math.PI), 12);
  }
});

it('holds one seeded random value per wrapped modulation cycle, even after a tempo seek', () => {
  const lfo = new Lfo(rate, 4, 19), noise = new Noise(19);
  lfo.sync(18000, 120, '1/4');
  expect(lfo.next(rate / 8)).toBe(0);
  const first = noise.next();
  expect(lfo.next(rate / 8)).toBe(first);
  expect(lfo.next(rate / 8)).toBe(first);
  lfo.sync(21000, 120, 1);
  expect(lfo.next(rate / 8)).toBe(noise.next());
  expect(lfo.phase).toBe(0);
});

it('predicts time to the next breath using the current dynamic, register and air reserve', () => {
  const player = new BreathPerformer(rate, new AcousticIdentity(42, 'wind'), { capacity:2 });
  const start = player.remaining(0.8, 0.5);
  expect(player.remaining(1, 1)).toBeLessThan(start);
  player.start(0.8, 0.5);
  for (let i = 0; i < 480; i++) player.next();
  expect(player.remaining(0.8, 0.5)).toBeCloseTo(start - 0.01, 10);
  player.stop();
  player.breathe();
  for (let i = 0; i < 480; i++) player.next();
  expect(player.remaining(0.8, 0.5)).toBeGreaterThan(start - 0.01);
});
