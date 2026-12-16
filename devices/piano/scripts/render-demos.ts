/**
 * Render the PR's listening examples offline through the device protocol (exactly what the studio
 * plays): node render-demos.ts <outdir>. Writes 16-bit 48 kHz stereo WAVs. Phrases are original.
 */
import { writeFileSync } from 'node:fs';
import { harness } from '@wubl/device/conformance';
import type { DeviceEvent } from '@wubl/device';
import { definition } from '../src/device.ts';
import { PRESETS } from '../src/presets.ts';

const SR = 48000; const B = 512;
type Ev = { t: number; on?: [number, number, number]; p?: [string, number] };
const at = (s: number) => Math.round(s * SR);

function render(preset: string, evs: Ev[], seconds: number, extra: Record<string, number> = {}): Float32Array {
  const vals = { ...PRESETS.find((p) => p.name === preset)!.values, ...extra, ...JSON.parse(process.env.PIANO_PARAMS ?? '{}') };
  const def = { ...definition, params: definition.params.map((p) => ({ ...p, default: vals[p.id] ?? p.default })) };
  const h = harness(def);
  const list: DeviceEvent[] = [];
  for (const e of evs) {
    if (e.on) { const [n, v, d] = e.on; list.push({ t: at(e.t), kind: 'on', note: n, vel: v }); list.push({ t: at(e.t + d), kind: 'off', note: n }); }
    if (e.p) list.push({ t: at(e.t), kind: 'param', id: e.p[0], value: e.p[1] } as unknown as DeviceEvent);
  }
  list.sort((a, b) => a.t - b.t);
  const blocks = Math.ceil((seconds * SR) / B);
  const out = new Float32Array(blocks * B * 2);
  for (let b = 0; b < blocks; b++) out.set(h.render(list.filter((e) => e.t >= b * B && e.t < (b + 1) * B)), b * B * 2);
  return out;
}
function wav(path: string, x: Float32Array): void {
  let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v));
  const g = pk > 0 ? Math.min(8, 0.89 / pk) : 1; // normalise to -1 dBFS peak for listening
  const n = x.length; const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(x[i]! * g * 32767))), 44 + i * 2);
  writeFileSync(path, buf);
  console.log(path, `peak ${pk.toFixed(3)} gain ${g.toFixed(2)}`);
}
const chord = (t: number, notes: number[], vel: number, dur: number, roll = 0.012): Ev[] => notes.map((n, i) => ({ t: t + i * roll, on: [n, vel * (0.92 + 0.08 * ((i * 7) % 3) / 2), dur] }));
const pedal = (t: number, v: number): Ev => ({ t, p: ['pedal', v] });

// 1. Chorale: pedalled progression with re-pedalling at each change (the bloom, resonance, double decay).
const chorale: Ev[] = [];
const prog = [[36, 48, 55, 64, 67, 72], [41, 53, 57, 65, 69, 72], [43, 55, 59, 62, 67, 74], [36, 48, 52, 60, 64, 67, 76]];
prog.forEach((c, i) => { const t = 0.2 + i * 2.6; chorale.push(pedal(t + 0.03, 0), pedal(t + 0.12, 100), ...chord(t, c, 0.5 + 0.1 * (i % 2), i === 3 ? 4.5 : 2.5, 0.018)); });
// 2. Touch: one key from pp to ff, then a fast scale over the range (velocity → timbre, register).
const touch: Ev[] = [];
[0.12, 0.25, 0.4, 0.55, 0.7, 0.85, 1].forEach((v, i) => touch.push({ t: 0.2 + i * 0.75, on: [60, v, 0.6] }));
for (let k = 0; k < 22; k++) touch.push({ t: 5.8 + k * 0.11, on: [24 + k * 4, 0.45 + 0.4 * (k / 22), 0.1] });
touch.push({ t: 8.4, on: [24, 0.9, 3] }, { t: 8.4, on: [36, 0.85, 3] }, { t: 8.45, on: [100, 0.7, 3] });
// 3. Nocturne melody over a left-hand arpeggio, half-pedalling.
const nocturne: Ev[] = [];
const lh = [[37, 44, 49, 53], [42, 49, 54, 57], [44, 51, 56, 60], [37, 44, 49, 53]];
const mel = [[0, 68, 1.2], [1.2, 66, 0.4], [1.6, 65, 0.4], [2, 66, 1.8], [4, 70, 1.2], [5.2, 68, 0.6], [5.8, 66, 0.2], [6, 65, 1.6], [8, 68, 0.8], [8.8, 73, 0.8], [9.6, 72, 0.4], [10, 68, 2], [12, 65, 3.5]];
lh.forEach((c, i) => { const t = 0.2 + i * 3; nocturne.push(pedal(t + 0.02, 0), pedal(t + 0.1, 70)); c.forEach((n, k) => { nocturne.push({ t: t + k * 0.375, on: [n, 0.38, 0.35] }, { t: t + 1.5 + k * 0.375, on: [c[3 - k]!, 0.33, 0.35] }); }); });
mel.forEach(([t, n, d]) => nocturne.push({ t: 0.2 + t!, on: [n!, 0.62, d!] }));
// 4. Jazz comping: rootless voicings, staccato and held, a walking line.
const jazz: Ev[] = [];
const voic = [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [55, 59, 62, 65]];
const walk = [38, 41, 43, 45, 43, 40, 38, 36, 43, 47, 48, 49, 50, 45, 43, 41];
walk.forEach((n, i) => jazz.push({ t: 0.2 + i * 0.5, on: [n, 0.6 + 0.1 * ((i * 5) % 3) / 2, 0.45] }));
voic.forEach((c, i) => { const t = 0.2 + i * 2; jazz.push(...chord(t + 0.25, c, 0.48, 0.18, 0.006), ...chord(t + 1.25, c, 0.55, 0.6, 0.006)); });
// 5. Boogie for the uprights and honky tonk.
const boogie: Ev[] = [];
const bass = [36, 40, 43, 45, 46, 45, 43, 40];
for (let bar = 0; bar < 3; bar++) for (let i = 0; i < 8; i++) { const t = 0.2 + bar * 2.4 + i * 0.3; const r = bar === 1 ? 5 : 0; boogie.push({ t, on: [bass[i]! + r, 0.7, 0.26] }); if (i % 2 === 1) boogie.push(...chord(t + 0.02, [64 + r, 67 + r, 70 + r], 0.66, 0.16, 0.004)); }
boogie.push(...chord(7.4, [36, 48, 64, 67, 70, 72], 0.85, 2.5, 0.01));
// 6. Pop: driving eighths in the right hand, octave bass.
const pop: Ev[] = [];
const popc = [[60, 64, 67], [59, 62, 67], [57, 60, 64], [57, 60, 65]]; const popb = [36, 43, 45, 41];
popc.forEach((c, i) => { for (let k = 0; k < 8; k++) pop.push(...chord(0.2 + i * 2 + k * 0.25, c, k % 2 ? 0.55 : 0.75, 0.2, 0.003)); pop.push({ t: 0.2 + i * 2, on: [popb[i]!, 0.85, 1.9] }, { t: 0.2 + i * 2, on: [popb[i]! - 12, 0.8, 1.9] }); });
// 7. Automation: the same chord struck every 1.2 s while SIZE sweeps upright → concert and WARMTH swings.
const auto: Ev[] = [];
for (let i = 0; i < 10; i++) { const t = 0.2 + i * 1.2; auto.push(...chord(t, [43, 55, 62, 67, 71], 0.7, 1.1, 0.01), { t: t - 0.05, p: ['size', (i / 9) * 100] }, { t: t - 0.05, p: ['warmth', 50 + 45 * Math.sin(i * 0.9)] }); }

const out = process.argv[2]!;
const jobs: [string, string, Ev[], number, Record<string, number>?][] = [
  ['01-concert-chorale', 'CONCERT GRAND', chorale, 15],
  ['02-concert-touch', 'CONCERT GRAND', touch, 12.5],
  ['03-nocturne', 'NOCTURNE', nocturne, 16],
  ['04-ballad-hall-chorale', 'BALLAD HALL', chorale, 15],
  ['05-felt-upright-nocturne', 'FELT UPRIGHT', nocturne, 16],
  ['06-jazz-club', 'JAZZ CLUB', jazz, 9],
  ['07-honky-tonk-boogie', 'HONKY TONK', boogie, 10.5],
  ['08-old-upright-boogie', 'OLD UPRIGHT', boogie, 10.5],
  ['09-studio-pop', 'STUDIO POP', pop, 9],
  ['10-intimate-close-nocturne', 'INTIMATE CLOSE', nocturne, 16],
  ['11-just-chorale', 'JUST CHORALE', chorale, 15],
  ['12-automation-size-warmth', 'CONCERT GRAND', auto, 13.5],
];
for (const [name, preset, evs, secs, extra] of jobs) wav(`${out}/${name}.wav`, render(preset, evs, secs, extra));
