import { expect, it } from 'vitest';
import { MASTER_RING, RINGS, routingGains } from '../src/mix.ts';
import { MixGraph, NO_LATENCY, RETURN_A, type MixPlan } from '../src/routing.ts';
import { DelayBank, DelayLine } from '../src/strip.ts';

it('keeps standalone nonpositive delays finite and separately owned', () => {
  const input = Float32Array.of(0.75, -0.5, 1, -1);
  const bank = new DelayBank();
  for (const frames of [0, -1]) {
    const line = new DelayLine(frames);
    const output = line.process(input, 2);
    expect(output).toEqual(input);
    expect(output.buffer).not.toBe(input.buffer);
    expect(line.process(null, 2)).toEqual(new Float32Array(4));
    expect(line.process(input, 1)).toEqual(input.slice(0, 2));
    expect(() => line.process(input, -1)).toThrow(RangeError);
    expect(bank.process('slot', 0, input, 2, frames)).toBe(input);
    expect(bank.process('slot', 2, null, 2, frames)).toBeNull();
    expect(bank.size).toBe(0);
  }
});

it('rejects unrepresentable delay lengths before replacing a live line', () => {
  const bank = new DelayBank();
  const input = Float32Array.of(0.125, -0.25);
  bank.process('slot', 0, input, 1, 1);
  expect(() => bank.process('slot', 1, null, 1, Infinity)).toThrow(RangeError);
  expect(() => new DelayLine(2 ** 32)).toThrow(RangeError);
  expect(() => new DelayLine(0.5)).toThrow(RangeError);
  expect(bank.process('slot', 1, null, 1, 1)).toEqual(input);
});

it('drains a delayed send exactly once when its instrument stops replying', () => {
  const strip = { volume: 0, pan: 0, mute: false, solo: false };
  const gains = routingGains([{ ...strip, sends: [{ db: 0 }] }], [strip]);
  const plan: MixPlan = {
    out: new Int16Array(RINGS).fill(MASTER_RING), direct: new Uint8Array(RINGS).fill(1),
    groups: [], returns: [true], masterFx: false, masterRing: false, busy: true,
  };
  const sends = new Int32Array(NO_LATENCY.sends.length);
  sends[0] = 2;
  const latency = { ...NO_LATENCY, sends, any: true };
  const received: Float32Array[] = [];
  const graph: MixGraph = new MixGraph({
    start(bus, t0, block) {
      expect(bus).toBe(RETURN_A);
      received.push(block);
      graph.done(bus, t0, block);
    },
  });
  const pulse = Float32Array.of(0.75, -0.5, 0, 0);
  for (const t0 of [0, 2, 4]) {
    graph.open(t0, 2, [0], plan, gains, gains, latency);
    if (t0 === 0) graph.done(0, t0, pulse);
    else graph.failTrack(0);
  }
  const silence = new Float32Array(4);
  expect(received).toEqual([silence, pulse, silence]);
  expect(graph.size).toBe(0);
});
