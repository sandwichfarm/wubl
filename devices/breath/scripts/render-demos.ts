/**
 * BREATH's listening examples, rendered offline through the device protocol (exactly what the studio plays):
 *
 *   node scripts/instruments/run.mjs devices/breath/scripts/render-demos.ts <wav dir> [docs dir] [names...]
 *
 * WAVs go to <wav dir> (intermediates, not committed); an MP3 and a spectrogram of each go to the docs
 * dir (default docs/instruments/breath). Every phrase is original.
 *
 * The success test (LI-001 §9.9): a bass clarinet plays D4 C4, then B♭3 A3 after too short a rest to
 * breathe in comfortably; the breath taken there makes the second phrase start a little late. The
 * reports the device sent are printed (and listed in the README).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DeviceSession } from '../../../packages/device/src/verify.ts';
import { eventsOf, renderDemo, spectrogram, toMp3, writeWav, type Demo, type NoteSpec } from '../../../scripts/instruments/lib.ts';
import { definition } from '../src/device.ts';
import { MODELS } from '../src/models.ts';
import { ART_OPTIONS } from '../src/params.ts';

const model = (title: string): number => { const i = MODELS.findIndex((m) => m.title === title); if (i < 0) throw new Error(title); return i; };
const art = (name: string): number => ART_OPTIONS.indexOf(name as never);

/**
 * An original tune in D dorian: [scale step, beats, slurred into the next note]. Played from `tonic`.
 * Two four-bar phrases with a breath between them.
 */
const TUNE: [number, number, boolean][] = [
  [0, 1, false], [2, 0.5, true], [3, 0.5, false], [4, 1.5, true], [3, 0.5, false], [2, 1, false], [1, 1, true], [0, 2, false],
  [4, 1, false], [5, 0.5, true], [6, 0.5, true], [7, 1.5, false], [6, 0.5, false], [4, 1, true], [3, 0.5, true], [2, 0.5, false], [1, 2, false],
];
const DORIAN = [0, 2, 3, 5, 7, 9, 10, 12, 14, 15];
function tune(tonic: number, bpm: number, start = 0.25): { notes: NoteSpec[]; seconds: number } {
  const beat = 60 / bpm; const notes: NoteSpec[] = []; let t = start;
  TUNE.forEach(([step, beats, slur], i) => {
    const d = beats * beat;
    // Slurred notes overlap the next a little (that is how a slur is written); the rest are released
    // a little early, and the end of the first phrase leaves a breath.
    const len = slur ? d + 0.03 : i === 7 ? d - 0.35 : d * 0.9;
    const vel = 0.5 + 0.15 * Math.sin(i * 0.9) + (i === 0 || i === 8 ? 0.1 : 0);
    notes.push([t, tonic + DORIAN[step]!, vel, len]);
    t += d;
  });
  return { notes, seconds: t + 1.2 };
}

const SUCCESS: Demo = {
  // D4 C4 slurred and held long enough to use some air, a short rest (a quick breath), B♭3 A3.
  name: 'success-bass-clarinet', seconds: 8.2, set: { model: model('BASS CLARINET') },
  notes: [[0.3, 62, 0.62, 1.75], [2.0, 60, 0.6, 2.2], [4.45, 58, 0.6, 1.35], [5.8, 57, 0.58, 1.8]],
};

const demos: Demo[] = [
  SUCCESS,
  // ---- the models (factory presets) ----
  ...MODELS.map((m, i): Demo => {
    // The tune spans 15 semitones: centre it in the model's comfortable range, on a D.
    const mid = Math.round((m.comfortable[0] + m.comfortable[1]) / 2) - 8;
    const tonic = mid + ((((2 - mid) % 12) + 18) % 12) - 6;
    const t = tune(tonic, m.family === 'double' && m.lowest < 40 ? 84 : 96);
    return { name: `model-${m.name.toLowerCase().replace(/\s+/g, '-')}`, seconds: t.seconds, notes: t.notes, set: { model: i } };
  }),
  // ---- technique ----
  {
    // The same four notes tongued, slurred, staccato, breath-attacked, accented and flutter-tongued.
    name: 'articulations-clarinet', seconds: 12.5, set: { model: model('CLARINET') },
    notes: ['TNG', 'LEG', 'STC', 'BRT', 'ACC', 'FLT'].flatMap((a, k) => [60, 62, 64, 67].map((n, j): NoteSpec => [0.25 + k * 2 + j * 0.4, n, 0.6, a === 'LEG' ? 0.43 : a === 'STC' ? 0.12 : 0.36])),
    fx: ['TNG', 'LEG', 'STC', 'BRT', 'ACC', 'FLT'].flatMap((a, k) => [60, 62, 64, 67].map((n, j) => [0.25 + k * 2 + j * 0.4, n, 'art', art(a)] as const)),
  },
  {
    // One long oboe note under PRESSURE: from just speaking to forte and back (the reed starts to beat).
    name: 'pressure-oboe', seconds: 7.5, set: { model: model('OBOE'), vibrato: 50 },
    notes: [[0.25, 69, 0.4, 6.8]],
    params: Array.from({ length: 61 }, (_, i) => [0.3 + i * 0.1, 'pressure', 60 + 90 * Math.sin((Math.PI * i) / 60)] as const),
  },
  {
    // A flute line with the breath audible: soft attacks, a long phrase, and the breaths between.
    name: 'breaths-flute', seconds: 14, set: { model: model('CONCERT FLUTE'), inhale: 70, breathy: 45 },
    notes: [[0.3, 74, 0.35, 2.2], [2.5, 76, 0.45, 1], [3.5, 79, 0.55, 2.5], [6.3, 77, 0.5, 0.6], [6.9, 76, 0.45, 0.6], [7.5, 74, 0.4, 2.0],
      [10.1, 71, 0.3, 1.0], [11.1, 74, 0.35, 2.4]],
  },
  {
    // Bassoon and bass clarinet in the low register (the same bass line).
    name: 'low-reeds', seconds: 11, set: { model: model('BASSOON') },
    notes: [[0.3, 38, 0.6, 0.9], [1.2, 45, 0.55, 0.9], [2.1, 43, 0.55, 0.45], [2.55, 41, 0.55, 0.45], [3.0, 40, 0.6, 1.8]],
    params: [[5.4, 'model', model('BASS CLARINET')]],
  },
];
// The low-reeds demo plays its line again after the model change.
const low = demos.find((d) => d.name === 'low-reeds')!;
(low as { notes: NoteSpec[] }).notes = [...low.notes!, ...low.notes!.map(([t, n, v, d]): NoteSpec => [t + 5.5, n, v, d])];

const [wavDir = '.spike/renders', docsDir = 'docs/instruments/breath', ...only] = process.argv.slice(2);
mkdirSync(wavDir, { recursive: true }); mkdirSync(docsDir, { recursive: true });

for (const d of demos) {
  if (only.length && !only.includes(d.name)) continue;
  const x = renderDemo(definition, d);
  const wav = join(wavDir, `${d.name}.wav`);
  const g = writeWav(wav, x);
  const mp3 = toMp3(wav, join(docsDir, `${d.name}.mp3`));
  const jpg = spectrogram(wav, join(docsDir, `${d.name}.jpg`));
  console.log(`${d.name}: gain ${g.toFixed(2)}${mp3 ? ', mp3' : ''}${jpg ? ', spectrogram' : ''}`);
  if (d === SUCCESS) {
    // What the player said about it (protocol 0.6 reports, inferred decisions included).
    const s = new DeviceSession(definition, { params: d.set });
    const evs = eventsOf(d); const total = Math.round(d.seconds * 48000); let ei = 0;
    while (s.frame < total) {
      const n = Math.min(512, total - s.frame); const block = [];
      while (ei < evs.length && evs[ei]!.t < s.frame + n) block.push(evs[ei++]!);
      s.block(n, block);
    }
    for (const m of s.replies) if (m.type === 'report') for (const e of (m as unknown as { entries: { kind: string; frame?: number; detail: string }[] }).entries) console.log(`  ${((e.frame ?? 0) / 48000).toFixed(2)} s  ${e.kind}: ${e.detail}`);
  }
}
