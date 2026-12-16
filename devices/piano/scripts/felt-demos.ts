/**
 * FELT (LI-001 chapter 07) renders: the §7.10 success test and one phrase on each §7.9 model, plus AGE
 * and QUALITY comparisons. Offline, through the device protocol (exactly what the studio plays), with
 * no effects after the piano. Writes an MP3 and a spectrogram per demo (the WAV is removed unless
 * --wav is given):
 *
 *   node scripts/instruments/run.mjs devices/piano/scripts/felt-demos.ts docs/instruments/felt [names…] [--wav]
 */
import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { renderDemos, type Demo, type NoteSpec } from '../../../scripts/instruments/lib.ts';
import { definition } from '../src/device.ts';
import { PRESETS } from '../src/presets.ts';

const preset = (name: string): Record<string, number> => ({ ...PRESETS.find((p) => p.name === name)!.values });

// §7.10: D2, A4, D5, E5, F5, E5 at a low velocity, several seconds apart. No pedal, no effects.
const SUCCESS: NoteSpec[] = [[0.3, 38, 0.22, 3.6], [4.5, 69, 0.2, 3.4], [8.6, 74, 0.2, 3.2], [12.6, 76, 0.19, 3.2], [16.6, 77, 0.21, 3.2], [20.6, 76, 0.18, 4.6]];

// An original phrase for the models: a slow left-hand arpeggio in D minor under a quiet melody, half-pedalled.
const phrase: NoteSpec[] = [];
const pedal: [number, string, number][] = [];
const lh = [[38, 45, 50, 53], [34, 41, 46, 50], [36, 43, 48, 52], [33, 40, 45, 49]];
lh.forEach((c, i) => {
  const t = 0.2 + i * 2.4;
  pedal.push([t + 0.02, 'pedal', 0], [t + 0.1, 'pedal', 75]);
  c.forEach((n, k) => phrase.push([t + k * 0.3, n, 0.32 + 0.04 * (k % 2), 0.5]));
});
const mel: [number, number, number][] = [[0.6, 69, 1.5], [2.1, 67, 0.6], [2.7, 65, 1.2], [4.0, 64, 0.8], [5.0, 65, 1.6], [6.6, 62, 0.8], [7.4, 64, 0.6], [8.0, 61, 1.2], [9.4, 62, 2.6]];
for (const [t, n, d] of mel) phrase.push([0.2 + t, n, 0.42, d]);
pedal.push([11.9, 'pedal', 0]);

// A pedalled chord, struck once: what QUALITY changes (sympathetic strings, dispersion detail).
const chord: NoteSpec[] = [[0.2, 38, 0.55, 5], [0.21, 50, 0.5, 5], [0.22, 57, 0.48, 5], [0.23, 62, 0.5, 5], [0.24, 65, 0.52, 5]];

const models = ['MIDNIGHT UPRIGHT', 'FELT STUDIO', 'CHAMBER GRAND', 'CONCERT GRAND II', 'OLD IVORY', 'NORDIC GRAND', 'DARK WALNUT', 'PREPARED FELT'];
const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');

const demos: Demo[] = [
  { name: 'success-test', seconds: 28, notes: SUCCESS },
  { name: 'success-test-chamber-grand', seconds: 28, notes: SUCCESS, set: preset('CHAMBER GRAND') },
  ...models.map((m, i): Demo => ({ name: `model-${i + 1}-${slug(m)}`, seconds: 14, notes: phrase, params: pedal, set: preset(m) })),
  { name: 'age-0', seconds: 14, notes: phrase, params: pedal, set: { age: 0 } },
  { name: 'age-100', seconds: 14, notes: phrase, params: pedal, set: { age: 100 } },
  { name: 'quality-sketch', seconds: 8, notes: chord, params: [[0, 'pedal', 100]], set: { quality: 0 } },
  { name: 'quality-render', seconds: 8, notes: chord, params: [[0, 'pedal', 100]], set: { quality: 2 } },
];

const args = process.argv.slice(2);
const out = args[0]!;
const keep = args.includes('--wav');
const only = args.slice(1).filter((a) => !a.startsWith('--'));
renderDemos(definition, demos, out, only);
if (!keep) for (const d of demos) { const w = join(out, `${d.name}.wav`); if (existsSync(w)) unlinkSync(w); }
