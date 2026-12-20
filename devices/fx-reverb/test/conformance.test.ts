import { describe, expect, it } from 'vitest';
import { createDeviceCore, type DeviceEvent, type DeviceToShell } from '@wubl/device';
import { checkDevice, harness } from '@wubl/device/conformance';
import { definition } from '../src/device.ts';

const B = 512;
const sine = (f: number, b: number) => Float32Array.from({ length: B * 2 }, (_, i) => Math.sin((2 * Math.PI * f * (b * B + (i >> 1))) / 48000) * 0.5);

/** Impulse response, fully wet, as [L[], R[]]. */
function ir(set: Record<string, number>, blocks: number) {
  const h = harness(definition);
  h.core.handle({ type: 'state.set', state: { params: { mix: 100, ...set } } });
  const L: number[] = []; const R: number[] = [];
  for (let b = 0; b < blocks; b++) {
    const x = new Float32Array(B * 2); if (b === 0) { x[0] = 1; x[1] = 1; }
    const pcm = h.render([], x);
    for (let i = 0; i < B; i++) { L.push(pcm[i * 2]!); R.push(pcm[i * 2 + 1]!); }
  }
  return { L, R };
}
const energy = (a: number[], from: number, to: number) => { let s = 0; for (let i = from; i < to; i++) s += a[i]! * a[i]!; return s; };

// Include the first wet reflections even at 96 kHz, a reset, and the full
// 20 ms mix transition, all inside one allowed (<= 8192 frame) render.
const automationFrames = 8101;
const automationInput = Float32Array.from({ length: automationFrames * 2 }, (_, i) => ((i * 73 + (i >> 1) * 29) % 211 - 105) / 140);
const automationEvents: DeviceEvent[] = [
  { t: 97, kind: 'param', id: 'damp', value: 91 },
  { t: 388, kind: 'param', id: 'size', value: 94 },
  { t: 817, kind: 'param', id: 'width', value: 22 },
  { t: 3200, kind: 'param', id: 'pre', value: 7 },
  { t: 4001, kind: 'panic' },
  { t: 4002, kind: 'param', id: 'mix', value: 60 },
  { t: 5501, kind: 'param', id: 'damp', value: 13 },
];

function renderAutomation(sampleRate: number, chunks: readonly number[]) {
  const replies: DeviceToShell[] = [];
  const core = createDeviceCore(definition, reply => replies.push(reply));
  core.handle({ type: 'configure', sampleRate, blockFrames: 512, encoding: 'f32' });
  core.handle({ type: 'state.set', state: { params: { size: 62, damp: 45, pre: 2, mix: 100, width: 100 } } });
  const output = new Float32Array(automationInput.length);
  let t0 = 0;
  let chunk = 0;
  while (t0 < automationFrames) {
    const count = Math.min(chunks[chunk++ % chunks.length]!, automationFrames - t0);
    const end = t0 + count;
    core.handle({ type: 'render', t0, frames: count, input: automationInput.subarray(t0 * 2, end * 2),
      events: automationEvents.filter(event => event.t >= t0 && event.t < end) });
    const reply = replies.at(-1);
    if (reply?.type !== 'block' || !(reply.pcm instanceof Float32Array)) throw Error('Expected f32 PCM');
    output.set(reply.pcm, t0 * 2);
    t0 = end;
  }
  return output;
}

describe('fx-reverb', () => {
  it('passes conformance', () => {
    const r = checkDevice(definition);
    console.log(`fx-reverb ${r.msPerBlock.toFixed(3)} ms/block`);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('hello hygiene', () => {
    const paged = new Set(definition.pages.flatMap((p) => p.params));
    for (const p of definition.params) { expect(p.name.length).toBeLessThanOrEqual(8); expect(p.name).toBe(p.name.toUpperCase()); expect(paged.has(p.id)).toBe(true); }
  });

  it('MIX = 0 is bit-exact dry', () => {
    const h = harness(definition);
    h.core.handle({ type: 'state.set', state: { params: { mix: 0, size: 100 } } });
    for (let b = 0; b < 20; b++) { const x = sine(330, b); expect(h.render([], x)).toEqual(x); }
  });

  it('pre-delay holds the tail back', () => {
    const { L } = ir({ pre: 100 }, 20);
    expect(energy(L, 0, 4800)).toBe(0); // 100 ms
    expect(energy(L, 4800, 20 * B)).toBeGreaterThan(0);
  });

  it('a bigger SIZE rings longer; a lower WIDTH collapses to mono', () => {
    const small = ir({ size: 10, pre: 1 }, 120); const big = ir({ size: 95, pre: 1 }, 120);
    const late = (r: { L: number[] }) => energy(r.L, 48000, 60000) / energy(r.L, 0, 12000);
    expect(late(big)).toBeGreaterThan(late(small) * 10);
    const mono = ir({ width: 0 }, 20);
    for (let i = 0; i < mono.L.length; i++) expect(mono.L[i]).toBeCloseTo(mono.R[i]!, 6);
    const wide = ir({ width: 100 }, 20);
    expect(wide.L.some((v, i) => Math.abs(v - wide.R[i]!) > 1e-3)).toBe(true);
  });

  it('tail decays to silence', () => {
    const { L } = ir({ size: 62 }, 400);
    expect(energy(L, 400 * B - 4800, 400 * B)).toBeLessThan(1e-8);
  });

  it.each([44100, 48000, 96000])('keeps exact automated PCM across render boundaries at %d Hz', sampleRate => {
    const contiguous = renderAutomation(sampleRate, [automationFrames]);
    const segmented = renderAutomation(sampleRate, [1, 17, 199, 512, 3, 683, 64]);
    expect(contiguous.subarray(0, 4001 * 2).some(sample => Math.abs(sample) > 0.001)).toBe(true);
    expect(contiguous.subarray(6000 * 2).some(sample => Math.abs(sample) > 0.1)).toBe(true);
    expect(new Uint32Array(segmented.buffer)).toEqual(new Uint32Array(contiguous.buffer));
  });
});
