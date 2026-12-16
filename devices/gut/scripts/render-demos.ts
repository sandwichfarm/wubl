/**
 * GUT's listening examples, rendered offline through the device protocol (exactly what the studio plays):
 *
 *   node scripts/instruments/run.mjs devices/gut/scripts/render-demos.ts <wav dir> [docs dir] [names...]
 *
 * WAVs go to <wav dir> (intermediates, not committed); an MP3 and a spectrogram of each go to the docs
 * dir (default docs/instruments/gut). Every phrase is original.
 *
 * The success test (LI-001 §10.14) renders one bass line twice, full range and through a 150 Hz
 * high-pass, at the same gain, so the two can be compared as a laptop speaker would play them.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Biquad } from '../../../packages/device/src/index.ts';
import { renderDemo, spectrogram, toMp3, writeWav, type Demo, type NoteSpec } from '../../../scripts/instruments/lib.ts';
import { definition } from '../src/device.ts';
import { MODELS } from '../src/models.ts';

const model = (title: string): number => { const i = MODELS.findIndex((m) => m.title === title); if (i < 0) throw new Error(title); return i; };

/** D minor, slow and syncopated: D2 — A1 C2 D2 | B♭1 — F2 — D2 | A1 — C2 E2 F2 | C2 — G1 — C2. */
export function dMinorLine(beat = 60 / 76, start = 0.2): NoteSpec[] {
  const bars: [number, number, number][][] = [
    [[38, 0, 1.5], [33, 1.5, 0.5], [36, 2, 0.5], [38, 2.5, 1.5]],
    [[34, 0, 1.25], [41, 1.25, 1.25], [38, 2.5, 1.5]],
    [[33, 0, 1.5], [36, 1.5, 0.5], [40, 2, 0.5], [41, 2.5, 1.5]],
    [[36, 0, 1.5], [31, 1.5, 1], [36, 2.5, 1.5]],
  ];
  const out: NoteSpec[] = [];
  let k = 0;
  for (let b = 0; b < 8; b++) {
    for (const [n, s, d] of bars[b % 4]!) {
      // Accents on the downbeats, a lighter touch on the pickups; the line lets go a little before the next note.
      const vel = s === 0 ? 0.72 : s % 1 === 0.5 ? 0.5 : 0.6;
      out.push([start + (b * 4 + s) * beat, n, vel + 0.04 * (((k++ * 5) % 3) - 1), d * beat * 0.92]);
    }
  }
  return out;
}

const beat = 60 / 76;
const LINE = dMinorLine(beat);
const LINE_SECONDS = 32 * beat + 1.6;

/** A plucked chord as notes (strummed by the device when STRUM > 0). */
const chord = (t: number, notes: number[], vel: number, dur: number): NoteSpec[] => notes.map((n) => [t, n, vel, dur] as const);

const demos: Demo[] = [
  // ---- the success test ----
  { name: 'success-dminor-full', seconds: LINE_SECONDS, notes: LINE, set: { model: model('STUDIO FINGER') } },
  // ---- the models (factory presets) ----
  ...MODELS.filter((m) => m.family !== 'guitar').map((m): Demo => ({
    name: `model-${m.name.toLowerCase()}`, seconds: 16 * beat + 1.5, notes: LINE.slice(0, 7), set: { model: MODELS.indexOf(m) },
  })),
  ...MODELS.filter((m) => m.family === 'guitar').map((m): Demo => {
    // A fingerpicked Dm – B♭ – F – C: thumb on the bass, i m a above (original pattern).
    const shapes = [[50, 57, 62, 65], [46, 53, 58, 62], [41, 53, 57, 60], [48, 55, 60, 64]];
    const notes: NoteSpec[] = [];
    const e = beat / 2;
    shapes.forEach((sh, b) => {
      const t0 = 0.2 + b * 4 * beat;
      notes.push([t0, sh[0]!, 0.66, 4 * beat]);
      [1, 2, 3, 2, 1, 2, 3].forEach((k, j) => notes.push([t0 + (j + 1) * e, sh[k]!, 0.5 + 0.05 * (k === 3 ? 1 : 0), 4 * beat - (j + 1) * e]));
    });
    return { name: `model-${m.name.toLowerCase()}`, seconds: 16 * beat + 2, notes, set: { model: MODELS.indexOf(m) } };
  }),
  // ---- technique ----
  {
    // Overlaps read as hammer-ons, pull-offs and slides, then the same line with gaps (plucked).
    name: 'legato-fretless', seconds: 9, set: { model: model('FRETLESS OAK'), legato: 70 },
    notes: [[0.2, 35, 0.7, 0.55], [0.7, 38, 0.65, 0.5], [1.15, 40, 0.65, 0.9], [2.0, 38, 0.6, 0.5], [2.45, 35, 0.6, 1.0],
      [4.5, 35, 0.7, 0.4], [5.0, 38, 0.65, 0.4], [5.5, 40, 0.65, 0.8], [6.4, 38, 0.6, 0.4], [6.9, 35, 0.6, 1.0]],
  },
  {
    name: 'slap-pop', seconds: 6, set: { model: model('STUDIO FINGER') },
    notes: [[0.2, 28, 0.85, 0.2], [0.6, 40, 0.8, 0.15], [0.8, 28, 0.6, 0.15], [1.0, 31, 0.8, 0.3], [1.4, 43, 0.85, 0.15], [1.8, 33, 0.8, 0.3], [2.2, 45, 0.8, 0.2], [2.6, 35, 0.75, 0.6],
      [3.4, 28, 0.85, 0.2], [3.8, 40, 0.8, 0.15], [4.0, 28, 0.6, 0.15], [4.2, 31, 0.8, 0.3], [4.6, 43, 0.85, 0.15], [5.0, 40, 0.8, 0.6]],
    fx: [[0.2, 28, 'art', 6], [0.6, 40, 'art', 7], [0.8, 28, 'art', 13], [1.0, 31, 'art', 6], [1.4, 43, 'art', 7], [1.8, 33, 'art', 6], [2.2, 45, 'art', 7], [2.6, 35, 'art', 6],
      [3.4, 28, 'art', 6], [3.8, 40, 'art', 7], [4.0, 28, 'art', 13], [4.2, 31, 'art', 6], [4.6, 43, 'art', 7], [5.0, 40, 'art', 7]],
  },
  {
    // The same pitch on four strings (STR fx): the timbre moves, the note does not.
    name: 'string-choice', seconds: 6.5, set: { model: model('STUDIO FINGER') },
    notes: [[0.2, 45, 0.65, 1.3], [1.7, 45, 0.65, 1.3], [3.2, 45, 0.65, 1.3], [4.7, 45, 0.65, 1.5]],
    fx: [[0.2, 45, 'str', 1], [1.7, 45, 'str', 2], [3.2, 45, 'str', 3], [4.7, 45, 'str', 4]],
  },
  {
    name: 'strum-folk', seconds: 8, set: { model: model('STEEL FOLK'), strum: 45 },
    // Down, down-up, up-down-up per bar (directions alternate by themselves): Dm for two bars, then C.
    notes: [0, 1, 2, 3].flatMap((bar) => [0, 1, 1.5, 2.5, 3, 3.5].flatMap((s, j) =>
      chord(0.2 + (bar * 4 + s) * beat, bar < 2 ? [50, 57, 62, 65] : [48, 52, 55, 60, 64], j === 0 ? 0.72 : s % 1 ? 0.5 : 0.62, (j === 5 ? 1 : 0.45) * beat))),
  },
  {
    // Natural harmonics at the 12th, 7th and 5th frets, then a palm-muted figure.
    name: 'harmonics-palm', seconds: 7, set: { model: model('CEDAR NYLON') },
    notes: [[0.2, 52, 0.6, 1.4], [0.2, 59, 0.6, 1.4], [1.7, 71, 0.6, 1.2], [1.7, 76, 0.6, 1.2], [3.0, 76, 0.55, 1.2],
      [4.4, 40, 0.65, 0.2], [4.7, 40, 0.6, 0.2], [5.0, 43, 0.65, 0.2], [5.3, 45, 0.65, 0.2], [5.6, 40, 0.65, 0.8]],
    fx: [[0.2, 52, 'art', 9], [0.2, 59, 'art', 9], [1.7, 71, 'art', 9], [1.7, 76, 'art', 9], [3.0, 76, 'art', 9],
      [4.4, 40, 'art', 8], [4.7, 40, 'art', 8], [5.0, 43, 'art', 8], [5.3, 45, 'art', 8], [5.6, 40, 'art', 8]],
  },
  {
    // A shift up the neck on a wound string (the squeak) and a dead note between plucks.
    name: 'mechanics-worn', seconds: 6, set: { model: model('WORN STRINGS') },
    notes: [[0.2, 29, 0.65, 0.6], [1.0, 41, 0.65, 0.6], [1.8, 29, 0.65, 0.5], [2.4, 33, 0.5, 0.12], [2.7, 41, 0.7, 1.5]],
    fx: [[1.0, 41, 'str', 4], [2.4, 33, 'art', 13]],
  },
];

const [wavDir = '.spike/renders', docsDir = 'docs/instruments/gut', ...only] = process.argv.slice(2);
mkdirSync(wavDir, { recursive: true }); mkdirSync(docsDir, { recursive: true });

function publish(name: string, x: Float32Array, gain?: number): number {
  const wav = join(wavDir, `${name}.wav`);
  let g: number;
  if (gain === undefined) g = writeWav(wav, x);
  else { const y = x.map((v) => v * gain); writeWav(wav, y, false); g = gain; }
  const mp3 = toMp3(wav, join(docsDir, `${name}.mp3`));
  const jpg = spectrogram(wav, join(docsDir, `${name}.jpg`));
  console.log(`${name}: gain ${g.toFixed(2)}${mp3 ? ', mp3' : ''}${jpg ? ', spectrogram' : ''}`);
  return g;
}

for (const d of demos) {
  if (only.length && !only.includes(d.name)) continue;
  const x = renderDemo(definition, d);
  const g = publish(d.name, x);
  if (d.name === 'success-dminor-full') {
    // The same render through a 150 Hz high-pass (12 dB/oct Butterworth per channel), at the same gain.
    const hp = [0, 1].map(() => new Biquad(48000, 'highpass', 150, Math.SQRT1_2));
    const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) y[i] = hp[i & 1]!.process(x[i]!);
    let ex = 0; let ey = 0; for (let i = 0; i < x.length; i++) { ex += x[i]! * x[i]!; ey += y[i]! * y[i]!; }
    console.log(`high-pass at 150 Hz keeps ${(10 * Math.log10(ey / ex)).toFixed(1)} dB of the line's energy`);
    publish('success-dminor-hpf150', y, g);
  }
}
