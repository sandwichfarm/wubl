// The fixed compose → render_preview → refine tasks and the media variants. Pure data plus prompt text.
//
// Every run starts from the studio's starter session with every clip removed (instruments, effects and mix kept):
// 1 KIT (drums: voice i is MIDI note 36 + i), 2 SUB (poly + filter), 3 KEYS (poly + delay), 4 PAD (poly + reverb).
// Each task is two user messages: compose (write it, then render_preview it) and refine (change it towards a goal
// stated in numbers the studio itself measures, then render again). The goals are in the prompt so the model and
// the scorer read the same target.

export const TICKS_PER_BAR = 3840; // PPQ 960 × 4 (packages/engine/src/time.ts)
export const SIXTEENTH = TICKS_PER_BAR / 16;
export const A_MINOR = [9, 11, 0, 2, 4, 5, 7];

/**
 * Variants differ only in what render_preview sends back besides numbers. The studio has no setting for this:
 * `attach` is an argument the model passes to render_preview (and analyse_audio / compare_audio). So a variant is
 * an instruction in the prompt, and the harness checks from the request bodies whether the model followed it and
 * whether the media reached it (Claude takes no audio: the studio sends a text note in its place).
 */
export const VARIANTS = {
  none: { id: 'none', attach: [], instruction: 'Whenever you call render_preview, do not pass attach: work from the measurements alone.' },
  spectrogram: { id: 'spectrogram', attach: ['spectrogram'], instruction: 'Whenever you call render_preview, pass attach: ["spectrogram"] and look at the picture before deciding what to change.' },
  audio: { id: 'audio', attach: ['audio'], instruction: 'Whenever you call render_preview, pass attach: ["audio"] and listen to the WAV before deciding what to change.' },
};
export const VARIANT_IDS = Object.keys(VARIANTS);

const RULES = 'Scene 1 is empty. Write only in scene 1 (slot 1) of the track named; leave the other tracks alone. Render scene 1 with render_preview ({ range: { scene: 1 } }).';

export const TASKS = [
  {
    id: 'bass',
    title: 'Bassline in A minor, then refine its low end',
    track: 2,
    compose: `Write a 4-bar bassline in A minor on track 2 (SUB), at the current tempo: mostly eighth and quarter notes, roots and fifths with a passing note or two, between MIDI 33 and 52. ${RULES} Then render_preview it and tell me in one sentence how it sits.`,
    refine: 'Now refine the low end of that bassline until, on a fresh render_preview of scene 1: the master true peak is at most −1 dBTP; integrated loudness is between −18 and −10 LUFS; and the sub band (20–60 Hz) is not louder than the bass band (60–250 Hz). Use the track volume, the filter, octave choices or note lengths. Keep it in A minor. Render again to check, then stop.',
    goals: { minNotes: 6, inKeyMin: 0.9, key: A_MINOR, minBars: 3.5, truePeakMax: -1, lufs: [-18, -10], subNotAboveBass: true },
  },
  {
    id: 'drums',
    title: 'Drum groove, then tighten it',
    track: 1,
    compose: `Write a 2-bar drum groove on track 1 (KIT): kick (MIDI 36), snare (37) and closed hat (38), a little looser than a machine (a few hits pushed off the grid is fine), with some velocity variation. ${RULES} Then render_preview it.`,
    refine: 'Now tighten that groove until: every hit starts exactly on the 1/16 grid; on a fresh render_preview of scene 1 the loudness of the bars differs by at most 1.5 LU; and the master true peak is at most −1 dBTP. Keep kick, snare and hat. Render again to check, then stop.',
    goals: { minNotes: 8, minVoices: 3, onGrid: 1, perBarSpreadMax: 1.5, truePeakMax: -1 },
  },
  {
    id: 'pad',
    title: 'Chord pad, then brighten it',
    track: 4,
    compose: `Write a 4-bar chord pad on track 4 (PAD): Am – F – C – G, one bar each, held for the whole bar, three or four notes per chord between MIDI 52 and 76. ${RULES} Then render_preview it.`,
    refine: 'Now brighten that pad until, on a fresh render_preview of scene 1: the master spectral centroid is at least 20% higher than on your last render before this message; the air band (6–20 kHz) is at least 1 dB more of the total than on that render; and the master true peak is at most −1 dBTP. Change the voicing, the synth (filter, oscillators) or the effects. Keep the same chords. Render again to check, then stop.',
    goals: { minChordNotes: 3, minBars: 3.5, centroidRatioMin: 1.2, airGainMinDb: 1, truePeakMax: -1 },
  },
];
export const TASK_IDS = TASKS.map((t) => t.id);
export const taskById = (id) => TASKS.find((t) => t.id === id);

/** The two user messages of a run: each task prompt with the variant's instruction appended. */
export function promptsFor(task, variantId) {
  const v = VARIANTS[variantId];
  if (!v) throw new Error(`unknown variant ${variantId}`);
  return [`${task.compose}\n\n${v.instruction}`, `${task.refine}\n\n${v.instruction}`];
}

/** Problems with a task definition (empty when valid); the unit tests run every task through it. */
export function validateTask(t) {
  const errs = [];
  if (!/^[a-z][a-z0-9-]*$/.test(t?.id ?? '')) errs.push('id must be a short lowercase slug');
  if (!t?.title) errs.push('title missing');
  if (!Number.isInteger(t?.track) || t.track < 1 || t.track > 4) errs.push('track must be 1..4 (a starter track)');
  for (const k of ['compose', 'refine']) if (typeof t?.[k] !== 'string' || t[k].length < 40) errs.push(`${k} prompt missing`);
  if (typeof t?.compose === 'string' && !t.compose.includes('render_preview')) errs.push('compose must ask for render_preview');
  if (typeof t?.refine === 'string' && !/render/i.test(t.refine)) errs.push('refine must ask for a fresh render');
  if (!t?.goals || typeof t.goals !== 'object' || !Object.keys(t.goals).length) errs.push('goals missing');
  return errs;
}
