/**
 * Render BOW's success test and listening examples offline through the device protocol (exactly what
 * the studio plays): `node scripts/instruments/run.mjs devices/bow/scripts/render-demos.ts docs/instruments/bow`
 * (add demo names to render only those). Writes WAV (not committed), MP3 and a spectrogram per demo.
 * Phrases are original.
 */
import { renderDemos, type Demo, type NoteSpec } from '../../../scripts/instruments/lib.ts';
import { definition } from '../src/device.ts';
import { ARTICULATIONS } from '../src/params.ts';
import { PRESETS } from '../src/presets.ts';

const preset = (name: string): Record<string, number> => ({ ...PRESETS.find((p) => p.name === name)!.values });
const art = (name: string): number => ARTICULATIONS.indexOf(name as (typeof ARTICULATIONS)[number]);
const ramp = (id: string, t0: number, t1: number, v0: number, v1: number, step = 0.1): [number, string, number][] => {
  const out: [number, string, number][] = [];
  for (let t = t0; t <= t1 + 1e-9; t += step) out.push([t, id, Math.round((v0 + ((v1 - v0) * (t - t0)) / (t1 - t0)) * 10) / 10]);
  return out;
};
/** A melody as [beat, note, beats] at `bpm`, slurred when `legato` (each note overlaps the next a little). */
const line = (start: number, bpm: number, notes: readonly (readonly [number, number, number])[], vel: number, legato = false): NoteSpec[] =>
  notes.map(([b, n, d]) => [start + (b * 60) / bpm, n, vel, (d * 60) / bpm + (legato ? 0.04 : -0.03)] as NoteSpec);

// §8.10 success test: a solo cello holds D3 for 8 s with rising expression and vibrato (automation of
// DYNAMIC and VIBRATO), slurs to F3, back to E3, and is released. The D3 is written sul G (STR III, a
// stopped note): on the open D string the vibrato could only reach it sympathetically.
const success: Demo = {
  name: '01-success-cello', seconds: 13.5, set: { ...preset('SOLO CELLO'), dynamic: 30, vibrato: 5 },
  notes: [[0.3, 50, 0.45, 8.05], [8.3, 53, 0.55, 1.55], [9.8, 52, 0.5, 2.0]],
  fx: [[0.3, 50, 'str', 3]],
  params: [...ramp('dynamic', 0.3, 7.8, 30, 92, 0.1), ...ramp('vibrato', 1.0, 7.8, 5, 75, 0.1), ...ramp('dynamic', 9.8, 11.8, 92, 55, 0.1)],
};

// A cello phrase: détaché, a slurred group with a slide, a held note that blooms, an upbeat.
const cello: Demo = {
  name: '02-cello-phrase', seconds: 13, set: preset('SOLO CELLO'),
  notes: [
    ...line(0.3, 72, [[0, 43, 1], [1, 50, 1], [2, 55, 1], [3, 57, 1.5]], 0.62),
    ...line(0.3 + (4.5 * 60) / 72, 72, [[0, 59, 0.5], [0.5, 57, 0.5], [1, 55, 0.5], [1.5, 54, 0.5], [2, 55, 2]], 0.58, true),
    ...line(0.3 + (9 * 60) / 72, 72, [[0, 62, 0.5], [0.5, 67, 3]], 0.7, true),
  ],
  fx: [[0.3 + (9.5 * 60) / 72, 67, 'sld', 2]],
  params: ramp('dynamic', 7.6, 11, 60, 90, 0.2),
};

// Articulations on one cello: arco, staccato, spiccato, marcato, tremolo, pizzicato, harmonics, sul tasto, sul ponticello.
const artic: Demo = (() => {
  const notes: NoteSpec[] = []; const fx: [number, number, string, number][] = [];
  let t = 0.3;
  const group = (name: string, ns: number[], step: number, dur: number, vel: number): void => {
    for (const n of ns) { notes.push([t, n, vel, dur]); fx.push([t, n, 'art', art(name)]); t += step; }
    t += 0.5;
  };
  group('ARCO', [50, 52, 53], 0.7, 0.65, 0.6);
  group('STACC', [50, 52, 53, 55, 57, 55], 0.25, 0.12, 0.65);
  group('SPICC', [57, 55, 53, 52, 50, 52, 53, 55], 0.14, 0.08, 0.6);
  group('MARCATO', [45, 50], 0.8, 0.7, 0.85);
  group('TREMOLO', [53], 2, 1.9, 0.6);
  group('PIZZ', [43, 50, 57, 55, 50], 0.4, 0.3, 0.75);
  group('HARMONIC', [62, 69, 74], 0.9, 0.85, 0.55);
  group('TASTO', [57, 55], 1.1, 1.05, 0.5);
  group('PONT', [57, 55], 1.1, 1.05, 0.6);
  return { name: '03-cello-articulations', seconds: t + 1.5, set: preset('SOLO CELLO'), notes, fx };
})();

// A violin: a singing line, then spiccato and a run.
const violin: Demo = {
  name: '04-violin', seconds: 11, set: preset('SOLO VIOLIN'),
  notes: [
    ...line(0.3, 66, [[0, 69, 1.5], [1.5, 71, 0.5], [2, 72, 1], [3, 76, 1], [4, 74, 2]], 0.6, true),
    ...line(0.3 + (6.5 * 60) / 66, 132, [[0, 79, 0.5], [0.5, 76, 0.5], [1, 72, 0.5], [1.5, 76, 0.5], [2, 79, 0.5], [2.5, 84, 0.5], [3, 83, 0.5], [3.5, 79, 0.5], [4, 81, 2]], 0.65),
  ],
  params: ramp('dynamic', 0.3, 5, 55, 85, 0.2),
};

// The double bass: a slow bowed line, then pizzicato.
const bass: Demo = {
  name: '05-double-bass', seconds: 11, set: preset('DOUBLE BASS'),
  notes: [...line(0.3, 60, [[0, 28, 2], [2, 31, 1], [3, 33, 1], [4, 35, 2]], 0.65, true), ...line(6.6, 100, [[0, 28, 0.9], [1, 35, 0.9], [2, 40, 0.9], [3, 38, 0.9], [4, 36, 0.9], [5, 35, 2]], 0.8)],
  fx: [6.6, 7.2, 7.8, 8.4, 9.0, 9.6].map((t, i) => [t, [28, 35, 40, 38, 36, 35][i]!, 'art', art('PIZZ')] as [number, number, string, number]),
};

// Chamber violins (four players, one phrase): a held melody, then a swell.
const chamber: Demo = {
  name: '06-chamber-violins', seconds: 11, set: preset('CHAMBER VLN'),
  notes: line(0.3, 60, [[0, 67, 2], [2, 69, 1], [3, 71, 1], [4, 72, 3], [7, 71, 2]], 0.55, true),
  params: [...ramp('dynamic', 4.3, 7, 50, 95, 0.1), ...ramp('dynamic', 7.1, 9, 95, 55, 0.1)],
};

// The full section: a four-part chorale, divided by range among the families.
const chorale: Demo = (() => {
  const chords = [[36, 55, 64, 72], [41, 57, 65, 72], [43, 55, 62, 71], [36, 52, 60, 67, 72]];
  const notes: NoteSpec[] = [];
  // Voice by voice, overlapping into the next chord (legato); a common tone is held across.
  for (let v = 0; v < 5; v++) {
    let start = -1; let note = -1;
    chords.forEach((c, i) => {
      const n = c[v] ?? -1;
      if (n === note) return;
      if (note >= 0) notes.push([0.3 + start * 2.2, note, 0.55 + 0.05 * start, (i - start) * 2.2 + 0.05]);
      start = i; note = n;
    });
    if (note >= 0) notes.push([0.3 + start * 2.2, note, 0.55 + 0.05 * start, (chords.length - 1 - start) * 2.2 + 3.4]);
  }
  return { name: '07-strings-chorale', seconds: 13, set: preset('STRINGS'), notes, params: [...ramp('dynamic', 0.3, 6.6, 45, 85, 0.2), ...ramp('dynamic', 6.8, 9.5, 85, 50, 0.2)] };
})();

// The full section in tremolo, then marcato hits.
const tutti: Demo = (() => {
  const notes: NoteSpec[] = []; const fx: [number, number, string, number][] = [];
  for (const n of [38, 50, 57, 65, 74]) { notes.push([0.3, n, 0.6, 3]); fx.push([0.3, n, 'art', art('TREMOLO')]); }
  [3.8, 4.4, 5.0].forEach((t, i) => { for (const n of [38 + i * 2, 50 + i * 2, 57 + i * 2, 62 + i * 2, 69 + i * 2]) { notes.push([t, n, 0.9, 0.35]); fx.push([t, n, 'art', art('MARCATO')]); } });
  for (const n of [43, 55, 62, 67, 71]) notes.push([5.8, n, 0.85, 3]);
  return { name: '08-strings-tutti', seconds: 10, set: preset('STRINGS'), notes, fx, params: ramp('dynamic', 0.3, 3.2, 40, 95, 0.1) };
})();

renderDemos(definition, [success, cello, artic, violin, bass, chamber, chorale, tutti], process.argv[2]!, process.argv.slice(3));
