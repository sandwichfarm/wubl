import { expect, it } from 'vitest';
import { sine } from '../src/bench/driver.ts';
import { openDefinition } from './bench-definition.ts';

const modules = import.meta.glob<Parameters<typeof openDefinition>[0]>('../../../devices/{fx-*,op1-*}/src/device.ts', {
  eager: true, import: 'definition',
});
const effects = Object.entries(modules).filter(([, def]) => def.role === 'effect');

const frames = 512;
const stop = 173;
const signal = sine(frames, 370, 0.75);
const quiet = new Float32Array(frames * 2);
const audible = (v: number) => Math.abs(v) > 1e-5;

it.each(effects)('cuts both channels on the panic sample and accepts fresh audio in %s', async (_path, def) => {
  const d = await openDefinition(def)();
  try {
    await d.reset();
    // Disable the phone's intentional line noise. Compression in multiband mode also exercises the crossover.
    const options: Record<string, number> = def.name === 'phone' ? { telemetry: 0 } : def.name === 'fx-comp' ? { mode: 1 } : {};
    const events = Object.entries(options).map(([id, value]) => ({ t: 0, kind: 'param' as const, id, value }));
    await d.render(0, frames, events, signal);
    const input = signal.slice();
    input.fill(0, stop * 2);
    const { pcm } = await d.render(frames, frames, [{ t: frames + stop, kind: 'panic' }], input);
    expect(pcm.subarray(0, stop * 2).some(audible)).toBe(true);
    expect(pcm.subarray(stop * 2).every((v) => v === 0)).toBe(true);
    // Keep listening through the 18,000-frame dotted-eighth delay at 120 BPM.
    let at = 2 * frames;
    for (; at < 2 * frames + 18000; at += frames) {
      const tail = await d.render(at, frames, [], quiet);
      expect(tail.pcm.every((v) => v === 0), `tail in block at ${at}`).toBe(true);
    }
    const next = await d.render(at, frames, [], signal);
    expect(next.pcm.some(audible)).toBe(true);
  } finally { d.close(); }
});
