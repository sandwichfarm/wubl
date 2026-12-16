/**
 * Offline rendering for the living instruments (LI-001): a device, through the device protocol (exactly
 * what the studio plays), to a 16-bit WAV, an MP3 and a log-frequency spectrogram. Generalised from
 * devices/piano/scripts/render-demos.ts. Use it from a device's own script:
 *
 * ```ts
 * import { renderDemos, type Demo } from '../../../scripts/instruments/lib.ts';
 * import { definition } from '../src/device.ts';
 * const demos: Demo[] = [{ name: '01-phrase', seconds: 6, notes: [[0.2, 50, 0.6, 1.5]] }];
 * renderDemos(definition, demos, process.argv[2]!);
 * ```
 * and run it with `node scripts/instruments/run.mjs devices/<id>/scripts/demos.ts docs/instruments/<id>/audio`.
 * MP3 and spectrograms need `ffmpeg` on the PATH (skipped with a warning without it).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DeviceDefinition, DeviceEvent } from '../../packages/device/src/index.ts';
import { renderDevice } from '../../packages/device/src/verify.ts';

export const SR = 48000;

/** [seconds, note, velocity, duration in seconds] */
export type NoteSpec = readonly [number, number, number, number];

export interface Demo {
  /** File name without extension. */
  readonly name: string;
  readonly seconds: number;
  readonly notes?: readonly NoteSpec[];
  /** [seconds, param id, value] automation. */
  readonly params?: readonly (readonly [number, string, number])[];
  /** [seconds, note, fx id, value]: per-note fx, sent just before that note-on. */
  readonly fx?: readonly (readonly [number, number, string, number])[];
  /** Parameter defaults for this demo (a preset). */
  readonly set?: Readonly<Record<string, number>>;
}

export const at = (s: number): number => Math.round(s * SR);

/** The demo's events, sorted. */
export function eventsOf(d: Demo): DeviceEvent[] {
  const list: DeviceEvent[] = [];
  for (const [t, id, value] of d.params ?? []) list.push({ t: at(t), kind: 'param', id, value });
  for (const [t, note, id, value] of d.fx ?? []) list.push({ t: at(t), kind: 'fx', note, id, value });
  for (const [t, note, vel, dur] of d.notes ?? []) { list.push({ t: at(t), kind: 'on', note, vel }); list.push({ t: at(t + dur), kind: 'off', note }); }
  // At one frame: params, then fx, then note-ons and offs (fx must precede its note-on).
  const order = { param: 0, fx: 1, off: 2, on: 3 } as Record<string, number>;
  return list.sort((a, b) => a.t - b.t || (order[a.kind] ?? 4) - (order[b.kind] ?? 4));
}

/** Render a demo through the protocol: interleaved stereo at 48 kHz. */
export function renderDemo(def: DeviceDefinition, d: Demo): Float32Array {
  const r = renderDevice(def, eventsOf(d), { seconds: d.seconds, params: d.set });
  if (r.faults.length) throw new Error(`${d.name}: device fault: ${r.faults[0]}`);
  const out = new Float32Array(r.L.length * 2);
  for (let i = 0; i < r.L.length; i++) { out[i * 2] = r.L[i]!; out[i * 2 + 1] = r.R[i]!; }
  return out;
}

/** 16-bit stereo WAV, normalised to −1 dBFS peak for listening (at most +18 dB). Returns the gain used. */
export function writeWav(path: string, x: Float32Array, normalise = true): number {
  let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v));
  const g = normalise && pk > 0 ? Math.min(8, 0.89 / pk) : 1;
  const n = x.length; const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(x[i]! * g * 32767))), 44 + i * 2);
  writeFileSync(path, buf);
  return g;
}

function ffmpeg(args: string[]): boolean {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (r.error) { console.warn(`ffmpeg not available (${r.error.message}): skipped`); return false; }
  return r.status === 0;
}

/** WAV → MP3 (VBR ~190 kbps). */
export const toMp3 = (wav: string, mp3: string): boolean => ffmpeg(['-i', wav, '-codec:a', 'libmp3lame', '-q:a', '2', mp3]);

/** WAV → log-frequency spectrogram image (.jpg or .png), with axes and a legend. */
export function spectrogram(wav: string, image: string, opts: { width?: number; height?: number } = {}): boolean {
  const w = opts.width ?? 1200; const h = opts.height ?? 420;
  return ffmpeg(['-i', wav, '-lavfi', `showspectrumpic=s=${w}x${h}:mode=combined:color=intensity:scale=log:fscale=log:legend=1:gain=1.4`, ...(image.endsWith('.jpg') ? ['-q:v', '3'] : []), image]);
}

/** Render every demo to `<out>/<name>.wav`, `.mp3` and `.jpg`. Pass names to render only those. */
export function renderDemos(def: DeviceDefinition, demos: readonly Demo[], out: string, only: readonly string[] = []): void {
  mkdirSync(out, { recursive: true });
  for (const d of demos) {
    if (only.length && !only.includes(d.name)) continue;
    const wav = join(out, `${d.name}.wav`);
    const g = writeWav(wav, renderDemo(def, d));
    const mp3 = toMp3(wav, join(out, `${d.name}.mp3`));
    const jpg = spectrogram(wav, join(out, `${d.name}.jpg`));
    console.log(`${d.name}: gain ${g.toFixed(2)}${mp3 ? ', mp3' : ''}${jpg ? ', spectrogram' : ''}`);
  }
}
