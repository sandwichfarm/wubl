import { describe, expect, it } from 'vitest';
import { ago, turnState } from '../src/history-view.ts';

describe('history ages', () => {
  it('reads short', () => {
    expect(ago(1000, 1000)).toBe('now');
    expect(ago(1000, 1400)).toBe('now');
    expect(ago(0, 1000)).toBe('1s');
    expect(ago(0, 59_999)).toBe('59s');
    expect(ago(0, 60_000)).toBe('1m');
    expect(ago(0, 3_600_000)).toBe('1h');
    expect(ago(0, 86_400_000 * 3)).toBe('3d');
    expect(ago(5000, 1000)).toBe('now');
  });
});

describe('agent turn span', () => {
  const t = { before: 4, after: 7 };
  it('ignores a turn that changed nothing', () => expect(turnState({ before: 4, after: 4 }, 4, 4)).toBe('none'));
  it('is ready where the turn left the history', () => expect(turnState(t, 7, 7)).toBe('ready'));
  it('is ready with redo steps beyond it', () => expect(turnState(t, 7, 9)).toBe('ready'));
  it('knows when the turn was undone', () => expect(turnState(t, 4, 7)).toBe('undone'));
  it('is stale after more edits or a partial undo', () => {
    expect(turnState(t, 8, 8)).toBe('stale');
    expect(turnState(t, 5, 7)).toBe('stale');
  });
  it('never jumps across a musician edit in a mixed turn', () => {
    const mixed = { ...t, interleaved: true };
    expect(turnState(mixed, t.after, t.after)).toBe('stale');
    expect(turnState(mixed, t.before, t.after)).toBe('stale');
  });
  it('is stale once the history was cleared', () => expect(turnState(t, 0, 0)).toBe('stale'));
});
