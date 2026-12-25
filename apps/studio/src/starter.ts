import { builtinPin } from './builtin-projection.ts';
import { emptyProject, newId, stepNote, TICKS_PER_BAR, TICKS_PER_STEP, type Clip, type Note, type Project, type Track } from '@wubl/engine';

const S = TICKS_PER_STEP;

function clip(name: string, bars: number, notes: Note[]): Clip {
  return { id: newId('clip'), name, lengthTicks: bars * TICKS_PER_BAR, notes };
}

function drums(pattern: Record<number, string>, name: string): Clip {
  const notes: Note[] = [];
  for (const [voice, row] of Object.entries(pattern)) {
    [...row.replace(/\s/g, '')].forEach((c, step) => {
      if (c !== '.') notes.push(stepNote(step, Number(voice), c === 'X' ? 1 : c === 'x' ? 0.75 : 0.45));
    });
  }
  return clip(name, 1, notes);
}

const n = (step: number, steps: number, pitch: number, vel = 0.8): Note => ({ tick: step * S, dur: steps * S, pitch, vel });

/** The first demo: a small A-minor groove in the session view (FILE → Starter groove; the e2e suites drive it). */
export function starterProject(): Project {
  const base = emptyProject('first wubl');
  const slots = (clips: readonly (Clip | null)[]) => base.scenes.map((_, i) => clips[i] ?? null);
  const dev = (kind: string) => ({ id: newId(kind), kind, pin: builtinPin(kind), params: {} });

  const kit: Clip[] = [
    drums({ 0: 'X...X...X...X...', 2: '..x...x...x...x.' }, 'INTRO'),
    drums({ 0: 'X...X...X...X..x', 1: '....X.......X...', 2: 'x.x.x.x.x.x.x.xx', 3: '..x...x...x...x.' }, 'GROOVE'),
    drums({ 0: 'X...X...X...X...', 1: '....X.......X..o', 2: 'xxxxxxxxxxxxxxxx', 4: '....X.......X...', 7: '.o..o.o..o..o.o.' }, 'LIFT'),
    drums({ 0: 'X..xX...X..xX...', 1: '....X.......X...', 2: 'x.xxx.xxx.xxx.xx', 3: '..X...X...X...X.', 4: '....x.......x...', 6: '.............ooo' }, 'DROP'),
  ];
  const bass: Clip[] = [
    clip('ROOT', 1, [n(0, 3, 45), n(4, 2, 45), n(7, 1, 57, 0.6), n(8, 3, 45), n(12, 2, 48), n(14, 2, 43)]),
    clip('WALK', 2, [n(0, 3, 45), n(4, 2, 45), n(8, 3, 43), n(12, 2, 43), n(16, 3, 41), n(20, 2, 41), n(24, 3, 40), n(28, 2, 43)]),
  ];
  const chords = (name: string): Clip => clip(name, 2, [
    ...[57, 60, 64].map((p) => n(0, 6, p, 0.7)),
    ...[55, 59, 62].map((p) => n(8, 6, p, 0.65)),
    ...[53, 57, 60].map((p) => n(16, 6, p, 0.65)),
    ...[52, 55, 59].map((p) => n(24, 3, p, 0.6)), ...[55, 59, 62].map((p) => n(27, 5, p, 0.7)),
  ]);
  const pad = clip('WASH', 4, [
    ...[45, 57, 64].map((p) => n(0, 30, p, 0.5)),
    ...[43, 55, 62].map((p) => n(32, 30, p, 0.5)),
  ]);

  const tracks: Track[] = base.tracks.map((t, i) => {
    switch (i) {
      case 0: return { ...t, name: 'KIT', instrument: dev('drums'), effects: [], volume: -4, slots: slots([kit[0]!, kit[1]!, kit[2]!, kit[3]!, null, kit[3]!, null, null]) };
      case 1: return { ...t, name: 'SUB', instrument: dev('poly'), effects: [dev('fx-filter')], volume: -8, slots: slots([null, bass[0]!, bass[0]!, bass[1]!, null, bass[1]!, null, null]) };
      case 2: return { ...t, name: 'KEYS', instrument: dev('poly'), effects: [dev('fx-delay')], volume: -12, pan: -0.15, slots: slots([chords('STAB'), chords('STAB'), chords('CHORDS'), chords('CHORDS'), chords('STAB'), null, null, null]) };
      case 3: return { ...t, name: 'PAD', instrument: dev('poly'), effects: [dev('fx-reverb')], volume: -14, pan: 0.1, slots: slots([pad, pad, pad, null, pad, pad, null, null]) };
      default: return t;
    }
  });
  const names = ['INTRO', 'GROOVE', 'LIFT', 'DROP', 'BREAK', 'DROP 2', 'OUTRO', '8'];
  return { ...base, tracks, scenes: base.scenes.map((scene, i) => names[i] ? { name: names[i] } : scene) };
}
