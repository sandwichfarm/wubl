import type { Note } from '@wubl/engine';

interface RollWindow {
  readonly firstStep: number;
  readonly endStep: number;
  readonly stepTicks: number;
  readonly low: number;
  readonly rows: number;
}

/** Each cell owns the first note in clip order that covers the step’s tick. */
export function rollNoteCells(notes: readonly Note[], window: RollWindow): ReadonlyMap<number, readonly (Note | undefined)[]> {
  const { firstStep, endStep, stepTicks, low, rows } = window;
  const byPitch = new Map<number, (Note | undefined)[]>();
  for (const note of notes) {
    if (note.pitch < low || note.pitch >= low + rows) continue;
    const from = Math.max(firstStep, Math.ceil(note.tick / stepTicks));
    const until = Math.min(endStep, Math.ceil((note.tick + note.dur) / stepTicks));
    if (from >= until) continue;
    let row = byPitch.get(note.pitch);
    if (!row) {
      row = new Array<Note | undefined>(endStep - firstStep);
      byPitch.set(note.pitch, row);
    }
    for (let step = from; step < until; step++) row[step - firstStep] ??= note;
  }
  return byPitch;
}
