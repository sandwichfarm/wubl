import type { Note } from '@wubl/engine';
import { expect, it } from 'vitest';
import { rollNoteCells } from '../src/ui/roll-grid.ts';

const WINDOW = { firstStep: 10, endStep: 16, stepTicks: 120, low: 48, rows: 30 };
const note = (pitch: number, tick: number, dur: number, vel = 0.6): Note => ({ pitch, tick, dur, vel });

it('keeps the first overlapping note and clips its painted cells at both page boundaries', () => {
  const trailing = note(60, 1690, 300);
  const first = note(60, 1250, 190, 0.5);
  const leading = note(60, 1000, 480);
  const cells = rollNoteCells([trailing, first, leading, note(47, 1200, 120), note(78, 1200, 120)], WINDOW);
  const row = cells.get(60)!;
  expect([...row]).toEqual([leading, first, leading, undefined, undefined, trailing]);
  expect(row[1]).toBe(first);
  expect([...cells.keys()]).toEqual([60]);
});

it('matches cell hit testing for off-grid attacks, short notes and pitches at the window edges', () => {
  const notes = [
    note(48, 1199, 1), note(48, 1200, 2), note(48, 1319, 1), note(48, 1320, 120),
    note(77, 800, 2000), note(77, 1400, 480), note(69, 1800, 120), note(69, 1920, 120),
  ];
  const cells = rollNoteCells(notes, WINDOW);
  for (const pitch of [48, 69, 77]) {
    for (let step = WINDOW.firstStep; step < WINDOW.endStep; step++) {
      const tick = step * WINDOW.stepTicks;
      const expected = notes.find(n => n.pitch === pitch && n.tick <= tick && tick < n.tick + n.dur);
      expect(cells.get(pitch)?.[step - WINDOW.firstStep]).toBe(expected);
    }
  }
});
