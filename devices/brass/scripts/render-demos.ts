/**
 * BRASS listening examples, rendered offline through the device protocol (exactly what the studio plays):
 *
 *   node scripts/instruments/run.mjs devices/brass/scripts/render-demos.ts [name …]
 *
 * MP3s and spectrograms go to docs/instruments/brass/, the 16-bit WAVs to .spike/brass/audio/ (not
 * committed). Phrases are original. The §12.13 success test is `success-horns` and, behind a sustained
 * D minor chord played by BOW's full string section, `success-horns-strings`.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderDemo, spectrogram, toMp3, writeWav, type Demo } from '../../../scripts/instruments/lib.ts';
import { definition } from '../src/device.ts';
import { MODELS } from '../src/models.ts';
// BOW only for the success test's string chord (render script only: the device does not depend on it).
import { definition as bow } from '../../bow/src/device.ts';
import { MODELS as BOW_MODELS } from '../../bow/src/models.ts';

const DOCS = 'docs/instruments/brass';
const WAVS = '.spike/brass/audio';
const model = (name: string): number => { const i = MODELS.findIndex((m) => m.name === name); if (i < 0) throw new Error(name); return i; };

/** DYNAMIC automation: piecewise-linear [seconds, percent] points, sent every 40 ms. */
function swell(points: readonly (readonly [number, number])[]): [number, string, number][] {
  const out: [number, string, number][] = [];
  for (let k = 0; k + 1 < points.length; k++) {
    const [t0, v0] = points[k]!; const [t1, v1] = points[k + 1]!;
    for (let t = t0; t < t1; t += 0.04) out.push([t, 'dynamic', v0 + ((v1 - v0) * (t - t0)) / (t1 - t0)]);
  }
  const last = points.at(-1)!; out.push([last[0], 'dynamic', last[1]]);
  return out;
}

// §12.13: four horns F4, D4, A3, D3 from ppp to mf and back to p over 12 seconds.
const SUCCESS: Demo = {
  name: 'success-horns', seconds: 13.5,
  set: { model: model('FOUR HORNS'), dynamic: 5 },
  notes: [[0.3, 65, 1, 12], [0.3, 62, 1, 12], [0.3, 57, 1, 12], [0.3, 50, 1, 12]],
  params: swell([[0, 5], [0.3, 5], [6.3, 55], [12.3, 25]]),
};

const PHRASES: Demo[] = [
  // A horn call, bell away: legato slurs, a valve change, a tongued repeat.
  { name: 'distant-horn', seconds: 9, set: { model: model('DISTANT HORN') },
    notes: [[0.3, 57, 0.55, 0.9], [1.15, 62, 0.6, 0.9], [2.0, 65, 0.7, 1.4], [3.35, 64, 0.6, 0.6], [3.9, 62, 0.55, 1.6], [5.8, 62, 0.45, 0.25], [6.15, 62, 0.5, 0.25], [6.5, 57, 0.4, 2.0]] },
  { name: 'natural-horn', seconds: 8, set: { model: model('NATURAL HORN') },
    notes: [[0.3, 60, 0.6, 0.8], [1.05, 64, 0.6, 0.8], [1.8, 67, 0.65, 0.8], [2.55, 72, 0.7, 1.2], [3.8, 71, 0.55, 0.6], [4.35, 69, 0.5, 0.6], [4.9, 67, 0.5, 2.2]] },
  // Harmon-muted trumpet, close and breathy, with vibrato and a fall back to p.
  { name: 'night-trumpet', seconds: 9, set: { model: model('NIGHT TRUMPET') },
    notes: [[0.3, 67, 0.45, 1.2], [1.45, 70, 0.5, 0.5], [1.95, 72, 0.55, 0.5], [2.45, 74, 0.6, 1.8], [4.4, 72, 0.4, 0.4], [4.8, 70, 0.4, 0.4], [5.2, 67, 0.35, 2.6]] },
  { name: 'cornet-song', seconds: 8, set: { model: model('CORNET SONG') },
    notes: [[0.3, 62, 0.55, 0.7], [1.0, 66, 0.6, 0.7], [1.7, 69, 0.65, 1.1], [2.8, 74, 0.7, 0.5], [3.3, 71, 0.6, 0.5], [3.8, 69, 0.55, 2.4]] },
  { name: 'flugel', seconds: 8, set: { model: model('FLUGEL') },
    notes: [[0.3, 60, 0.4, 1.1], [1.4, 63, 0.45, 0.6], [2.0, 65, 0.5, 0.6], [2.6, 67, 0.5, 2.0], [4.7, 63, 0.35, 2.5]] },
  // Trombone and bass trombone: a slide glissando and low swells.
  { name: 'low-warmth', seconds: 9, set: { model: model('LOW WARMTH'), artic: 10 },
    notes: [[0.3, 46, 0.5, 1.4], [1.7, 41, 0.55, 1.6], [3.4, 43, 0.6, 1.2], [4.6, 50, 0.7, 1.4], [6.0, 46, 0.45, 2.4]] },
  { name: 'euphonium', seconds: 8, set: { model: model('EUPHONIUM') },
    notes: [[0.3, 53, 0.5, 0.9], [1.2, 58, 0.55, 0.9], [2.1, 62, 0.6, 1.2], [3.3, 60, 0.5, 0.6], [3.9, 58, 0.5, 2.6]] },
  { name: 'tuba-floor', seconds: 8, set: { model: model('TUBA FLOOR') },
    notes: [[0.3, 34, 0.5, 1.4], [1.8, 38, 0.5, 1.0], [2.9, 41, 0.55, 1.0], [4.0, 29, 0.6, 3.2]] },
  { name: 'old-brass', seconds: 7, set: { model: model('OLD BRASS') },
    notes: [[0.3, 64, 0.5, 0.5], [0.8, 67, 0.55, 0.5], [1.3, 72, 0.6, 1.2], [2.6, 71, 0.5, 0.4], [3.0, 69, 0.5, 0.4], [3.4, 67, 0.45, 2.6]] },
  // Five players, five instruments: a chorale.
  { name: 'chamber-brass', seconds: 10, set: { model: model('CHAMBER BRASS') },
    notes: [
      [0.3, 74, 0.55, 2.0], [0.3, 69, 0.5, 2.0], [0.3, 65, 0.5, 2.0], [0.3, 57, 0.5, 2.0], [0.3, 38, 0.55, 2.0],
      [2.3, 72, 0.6, 2.0], [2.3, 67, 0.55, 2.0], [2.3, 64, 0.55, 2.0], [2.3, 55, 0.55, 2.0], [2.3, 36, 0.6, 2.0],
      [4.3, 74, 0.5, 4.5], [4.3, 69, 0.45, 4.5], [4.3, 66, 0.45, 4.5], [4.3, 57, 0.45, 4.5], [4.3, 38, 0.5, 4.5],
    ],
    params: swell([[4.3, 100], [6.3, 100], [8.8, 30]]) },
  // Four horns in unison on one long note: they stagger their breaths so the note never breaks.
  { name: 'four-horns-unison', seconds: 26, set: { model: model('FOUR HORNS') }, notes: [[0.3, 62, 0.6, 25]] },
];

/** BOW's full string section on a sustained D minor chord (D2 D3 A3 D4 F4 A4), held p through the swell. */
const STRINGS: Demo = {
  name: 'strings-d-minor', seconds: 13.5,
  set: { model: BOW_MODELS.findIndex((m) => m.label === 'STRINGS'), dynamic: 40 },
  notes: [[0, 38, 0.5, 12.6], [0, 50, 0.5, 12.6], [0, 57, 0.5, 12.6], [0, 62, 0.5, 12.6], [0, 65, 0.5, 12.6], [0, 69, 0.5, 12.6]],
};

function emit(name: string, x: Float32Array): void {
  const wav = join(WAVS, `${name}.wav`);
  const g = writeWav(wav, x);
  const mp3 = toMp3(wav, join(DOCS, `${name}.mp3`));
  const jpg = spectrogram(wav, join(DOCS, `${name}.jpg`));
  let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v));
  console.log(`${name}: device peak ${pk.toFixed(3)}, listening gain ${g.toFixed(2)}${mp3 ? ', mp3' : ''}${jpg ? ', spectrogram' : ''}`);
}

const only = process.argv.slice(2);
const want = (n: string) => !only.length || only.includes(n);
mkdirSync(DOCS, { recursive: true }); mkdirSync(WAVS, { recursive: true });
if (want('success-horns') || want('success-horns-strings')) {
  const horns = renderDemo(definition, SUCCESS);
  if (want('success-horns')) emit('success-horns', horns);
  if (want('success-horns-strings')) {
    // Both devices at unity gain, as two tracks with their faders at 0 dB.
    const strings = renderDemo(bow, STRINGS);
    const mix = new Float32Array(horns.length);
    for (let i = 0; i < mix.length; i++) mix[i] = horns[i]! + (strings[i] ?? 0);
    emit('success-horns-strings', mix);
  }
}
for (const d of PHRASES) if (want(d.name)) emit(d.name, renderDemo(definition, d));
