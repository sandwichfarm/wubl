/**
 * Pure helpers for the history browser and the agent's UNDO THIS TURN card: how old a step is, and where an agent
 * turn sits in the undo history now that the musician may have moved since.
 */

/** A step's age, short: `now`, `12s`, `4m`, `2h`, `3d`. */
export function ago(at: number, now: number): string {
  const s = Math.max(0, Math.floor((now - at) / 1000));
  if (s < 1) return 'now';
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

/** One agent turn's place in the history: `before` steps were applied when it began, `after` when it ended. */
export interface TurnSpan { readonly before: number; readonly after: number; readonly interleaved?: boolean }

/**
 * What the card can do with a turn, given the history now (`applied` steps applied, `total` remembered).
 * `none`: the turn changed nothing. `ready`: the history is where the turn left it, so going back to `before` undoes
 * exactly the turn. `undone`: it was undone and redo can bring it back. `stale`: the history moved on (other edits,
 * a jump or a clear), so a jump would take more or less than the turn with it.
 */
export function turnState(t: TurnSpan, applied: number, total: number): 'none' | 'ready' | 'undone' | 'stale' {
  if (t.after <= t.before) return 'none';
  if (t.interleaved || total < t.after) return 'stale';
  if (applied === t.after) return 'ready';
  if (applied === t.before) return 'undone';
  return 'stale';
}
