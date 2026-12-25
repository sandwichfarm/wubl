import { dbToGain, gainToDb, sincKernel } from '@wubl/device';
import { B, SR, harness } from '@wubl/device/conformance';
import { expect, it } from 'vitest';
import { definition, meters } from '../src/device.ts';

type Change = { t: number; kind: 'panic' } | { t: number; kind: 'param'; id: 'release'; value: number };

const ceiling = dbToGain(-1.05);
const kernel = sincKernel(257, 0.08);
const scale = 8 / kernel.reduce((sum, v) => sum + v, 0);
const weights = kernel.map(v => v * scale);

// Convolve each channel directly against the original input, including silence.
// Every phase uses the full available history, even if the latest samples match.
function segment(input: Float32Array, first: number, n: number, channel: number): number {
  let peak = 0;
  for (let phase = 1; phase < 8; phase++) {
    let value = 0;
    for (let i = Math.max(first, n - 31); i <= n; i++) {
      value += input[2 * i + channel]! * weights[8 * (n - i) + phase]!;
    }
    peak = Math.max(peak, Math.abs(value));
  }
  return peak;
}

// Use a linear history and scan each 97-frame window independently. The final
// averaging step keeps the limiter's summation order for exact Float32 output.
function reference(input: Float32Array, changes: readonly Change[]): Float32Array {
  const events = new Map(changes.map(e => [e.t, e] as const));
  const frames = input.length / 2;
  const output = new Float32Array(input.length);
  const required = new Float64Array(frames);
  const released = new Float64Array(frames + 97).fill(1);
  let first = 0, previous = 0, release = 120, gain = 1, sum = 97;
  for (let n = 0; n < frames; n++) {
    const event = events.get(n);
    if (event?.kind === 'param') release = event.value;
    if (event?.kind === 'panic') {
      first = n;
      gain = 1;
      sum = 97;
      released.fill(1, n, n + 97);
    }

    const current = Math.max(segment(input, first, n, 0), segment(input, first, n, 1));
    const at = 2 * (n - 16);
    const sample = n - first < 16 ? 0 : Math.max(Math.abs(input[at]!), Math.abs(input[at + 1]!));
    const peak = Math.max(previous, current, sample);
    previous = current;
    required[n] = peak > ceiling ? ceiling / peak : 1;
    const held = Math.min(...required.subarray(Math.max(first, n - 96), n + 1));
    const step = 1 - Math.exp(-1 / ((release / 1000) * SR));
    gain = held < gain ? held : gain + (held - gain) * step;
    released[n + 97] = gain;
    sum += gain - released[n]!;
    if (n % 97 === 96) sum = released.subarray(n + 1, n + 98).reduce((a, b) => a + b, 0);

    if (n - first < 112) continue;
    for (let channel = 0; channel < 2; channel++) {
      const delayed = input[2 * (n - 112) + channel]!;
      output[2 * n + channel] = Math.max(-ceiling, Math.min(ceiling, delayed * (sum / 97)));
    }
  }
  return output;
}

function check(input: Float32Array, changes: readonly Change[] = []): Float32Array {
  const expected = reference(input, changes);
  const device = harness(definition);
  const actual = new Float32Array(input.length);
  for (let offset = 0; offset < input.length; offset += 2 * B) {
    const events = changes.filter(e => e.t >= device.t && e.t < device.t + B);
    actual.set(device.render(events, input.subarray(offset, offset + 2 * B)), offset);
  }
  expect(new Uint32Array(actual.buffer)).toEqual(new Uint32Array(expected.buffer));
  return actual;
}

it('links inter-sample peaks across silence, equal channels and one-sided transients', () => {
  const input = new Float32Array(6 * B);
  // A quarter-rate tone whose sample peaks fit but whose interpolated peaks exceed the ceiling.
  for (let n = 32; n < B; n++) input[2 * n] = input[2 * n + 1] = n % 4 < 2 ? 0.75 : -0.75;
  input.fill(0.125, 2 * B);
  input[2 * (B + 31) + 1] = 3;
  input.fill(0, 2 * (B + 64), 2 * (B + 97));
  input[2 * (B + 97)] = -4;
  const output = check(input);
  const tone = 2 * (112 + 256);
  expect(output[tone]).toBeLessThan(0.75);
  expect(output[tone]).toBeGreaterThan(0);
  expect(output[tone]).toBe(output[tone + 1]);
  expect(output[2 * (112 + B + 31)]).toBeLessThan(0.125);
});

it('expires each held peak at the correct frame through release changes and ring wraps', () => {
  const input = new Float32Array(8 * B).fill(0.125);
  // Detector delay puts the peaks at slots 95, 96 and 0 in successive windows.
  for (const n of [79, 177, 275, 467, 759, 1051]) input[2 * n + 1] = 2 + n % 5;
  const changes = [31, 32, 33, 95, 96, 97, 98, 511, 512, 513, 1051].map<Change>((t, i) =>
    ({ t, kind: 'param', id: 'release', value: i % 2 ? 1000 : 5 }));
  const output = check(input, changes);
  // A right-channel peak at frame 79 must already duck the first delayed left sample.
  expect(output[2 * 112]).toBeGreaterThan(0);
  expect(output[2 * 112]).toBeLessThan(0.125);
  expect(output[2 * 1500]).toBeLessThan(output[2 * 2000]!);
  expect(output[2 * 2000]).toBeLessThan(0.125);
  // Release is monotone here. The first frame gives the final block's deepest reduction.
  expect(meters.gr).toBeCloseTo(gainToDb(output[2 * 3 * B]! / 0.125), 5);
});

it('panic clears the delay and gain hold while retaining the immediately preceding segment', () => {
  const input = new Float32Array(6 * B).fill(0.125);
  const first = 401, second = 1045;
  input[2 * (first - 17) + 1] = 4;
  input[2 * (second - 37)] = 4;
  const output = check(input, [{ t: first, kind: 'panic' }, { t: second, kind: 'panic' }]);
  for (const at of [first, second]) {
    expect(output.slice(2 * at, 2 * (at + 112))).toEqual(new Float32Array(224));
  }
  expect(output[2 * (first + 112)]).toBeLessThan(0.125);
  expect(output[2 * (second + 112)]).toBe(0.125);
  expect(meters.gr).toBe(0);
});
