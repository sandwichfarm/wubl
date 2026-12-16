import { harness } from '@wubl/device/conformance';
import type { DeviceDefinition, DeviceEvent } from '@wubl/device';
import { definition } from '../src/device.ts';

export const SR = 48000;
export const B = 512;
/** The brass with some defaults changed (how tests set a patch). */
export const withDefaults = (set: Record<string, number>): DeviceDefinition =>
  ({ ...definition, params: definition.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });

/** Render `seconds` of the events; returns mono (L+R)/2 and the stereo channels. */
export function play(events: DeviceEvent[], seconds: number, set: Record<string, number> = {}): { mono: Float64Array; L: Float64Array; R: Float64Array } {
  const h = harness(withDefaults(set));
  const blocks = Math.ceil((seconds * SR) / B);
  const L = new Float64Array(blocks * B); const R = new Float64Array(blocks * B); const mono = new Float64Array(blocks * B);
  for (let b = 0; b < blocks; b++) {
    const pcm = h.render(events.filter((e) => e.t >= b * B && e.t < (b + 1) * B));
    for (let i = 0; i < B; i++) { L[b * B + i] = pcm[i * 2]!; R[b * B + i] = pcm[i * 2 + 1]!; mono[b * B + i] = (pcm[i * 2]! + pcm[i * 2 + 1]!) / 2; }
  }
  return { mono, L, R };
}
export const at = (s: number): number => Math.round(s * SR);
export function rms(x: Float64Array, from: number, to: number): number { let s = 0; for (let i = from; i < to; i++) s += x[i]! * x[i]!; return Math.sqrt(s / Math.max(1, to - from)); }
export const dB = (x: number): number => 20 * Math.log10(Math.max(1e-12, x));
