import { describe, expect, it } from 'vitest';
import { Fingering, REST, type Assignment, type Problem, type Request } from '../src/fingering.ts';
import { MODELS } from '../src/models.ts';

const SR = 48000;
const model = (title: string) => MODELS.find((m) => m.title === title)!;
const boardOf = (title: string) => { const m = model(title); return { open: m.open, frets: m.frets, fretted: m.fretted, span: m.span, hand: m.hand }; };
const req = (note: number, extra: Partial<Request> = {}): Request => ({ note, string: -1, art: 'AUT', finger: -1, ...extra });
const opts = { legato: 0.6, unconstrained: false, fingers: 0, single: -1 as const };

function plan(f: Fingering, notes: Request[], frame: number, o = opts): { out: Assignment[]; problems: Problem[] } {
  const out: Assignment[] = []; const problems: Problem[] = [];
  f.plan(notes, frame, o, out, problems);
  return { out, problems };
}

describe('gut: fingering (§10.4)', () => {
  it('chooses a string and position like a bassist: A2 in first position is the G string, second fret', () => {
    const f = new Fingering(boardOf('STUDIO FINGER'), SR);
    const { out } = plan(f, [req(45)], 0);
    expect(out[0]).toMatchObject({ string: 3, fret: 2, ghost: false });
  });

  it('takes an explicit string (STR fx): A2 on the E string is the 17th fret', () => {
    const f = new Fingering(boardOf('STUDIO FINGER'), SR);
    const { out, problems } = plan(f, [req(45, { string: 0 })], 0);
    expect(out[0]).toMatchObject({ string: 0, fret: 17 });
    expect(problems).toEqual([]);
  });

  it('reports an explicit string that cannot play the note, and chooses one that can', () => {
    const f = new Fingering(boardOf('STUDIO FINGER'), SR);
    const { out, problems } = plan(f, [req(30, { string: 3 })], 0);
    expect(problems[0]?.kind).toBe('override');
    expect(out[0]!.string).toBe(0);
  });

  it('prefers open strings in low positions, and stays in position up the neck', () => {
    const f = new Fingering(boardOf('STUDIO FINGER'), SR);
    expect(plan(f, [req(38)], 0).out[0]).toMatchObject({ string: 2, fret: 0 }); // open D
    f.release(38, SR * 0.4);
    // Up at the seventh position, D3 stays under the hand (G string 7).
    plan(f, [req(45, { string: 2 })], SR * 0.5); // A2 on the D string, 7th fret
    expect(f.hand).toBeGreaterThanOrEqual(4); // covers frets 4–7
    f.release(45, SR * 0.9);
    const d3 = plan(f, [req(50)], SR * 1.0).out[0]!;
    expect(d3).toMatchObject({ string: 3, fret: 7 });
  });

  it('moves the hand for a distant note and says how far (for the movement noise)', () => {
    const f = new Fingering(boardOf('STUDIO FINGER'), SR);
    plan(f, [req(29)], 0); // F1, E string fret 1
    f.release(29, SR * 0.4);
    const far = plan(f, [req(41, { string: 0 })], SR * 0.5).out[0]!; // F2 on the E string, 13th fret
    expect(far.shift).toBeGreaterThanOrEqual(9); // first position to about the tenth
    f.release(41, SR * 0.9);
    const near = plan(f, [req(43)], SR * 1.0).out[0]!; // G2 open, no shift
    expect(near.shift).toBe(0);
  });

  it('puts the hand back at rest after a pause', () => {
    const f = new Fingering(boardOf('STUDIO FINGER'), SR);
    plan(f, [req(45, { string: 0 })], 0);
    expect(f.hand).toBeGreaterThan(10);
    f.release(45, 1000);
    plan(f, [req(36)], 1000 + REST * SR + 1);
    expect(f.hand).toBeLessThanOrEqual(3);
  });

  it('a four-string bass has four strings: a fifth simultaneous note is a conflict, played on an extra string', () => {
    const f = new Fingering(boardOf('STUDIO FINGER'), SR);
    const { out, problems } = plan(f, [req(28), req(33), req(38), req(43), req(45)], 0);
    expect(out.filter((a) => !a.ghost).length).toBe(4);
    expect(out.filter((a) => a.ghost).length).toBe(1);
    expect(problems.some((p) => p.kind === 'conflict')).toBe(true);
    // Unconstrained: every note its own string-like voice, no conflict.
    const g = new Fingering(boardOf('STUDIO FINGER'), SR);
    const free = plan(g, [req(28), req(33), req(38), req(43), req(45)], 0, { ...opts, unconstrained: true });
    expect(free.problems).toEqual([]);
  });

  it('finds a playable guitar voicing, and reports one that is impossible instead of rewriting it', () => {
    const f = new Fingering(boardOf('STEEL FOLK'), SR);
    // An open C major chord: C3 E3 G3 C4 E4 on five strings.
    const ok = plan(f, [req(48), req(52), req(55), req(60), req(64)], 0);
    expect(ok.problems).toEqual([]);
    expect(new Set(ok.out.map((a) => a.string)).size).toBe(5);
    expect(Math.max(...ok.out.filter((a) => a.fret > 0).map((a) => a.fret))).toBeLessThanOrEqual(5);
    // E2 and F2 together: only the low E string reaches either.
    const g = new Fingering(boardOf('STEEL FOLK'), SR);
    const bad = plan(g, [req(40), req(41)], 0);
    const c = bad.problems.find((p) => p.kind === 'conflict')!;
    expect(c.detail).toMatch(/no free string for/);
    expect(c.alternative?.note).toBe(c.note + 12); // what a player would do: an octave up, on another string
    expect(bad.out.map((a) => a.note)).toEqual([40, 41]); // as written
  });

  it('reads overlap as legato on a ringing string: hammer-on, pull-off, slide (§10.10)', () => {
    const f = new Fingering(boardOf('STUDIO FINGER'), SR);
    plan(f, [req(35)], 0); // B1: A string fret 2
    const up = plan(f, [req(37)], SR * 0.3).out[0]!; // overlap, a whole tone up
    expect(up).toMatchObject({ transition: 'hammer', from: 35, string: 1, explicit: false });
    f.release(35, SR * 0.31);
    const down = plan(f, [req(35)], SR * 0.6).out[0]!; // C#2 still held: back down
    expect(down).toMatchObject({ transition: 'pull', from: 37, string: 1 });
    const slide = plan(f, [req(40)], SR * 0.9).out[0]!; // B1 still held: up a fourth
    expect(slide).toMatchObject({ transition: 'slide', from: 35, string: 1, fret: 7 });
    // An explicit articulation wins over inference.
    const ham = plan(f, [req(42, { art: 'HAM' })], SR * 1.2).out[0]!;
    expect(ham).toMatchObject({ transition: 'hammer', explicit: true });
  });

  it('a chord is never a legato transition, and LEGATO 0 never infers one', () => {
    const f = new Fingering(boardOf('STUDIO FINGER'), SR);
    plan(f, [req(35)], 0);
    expect(plan(f, [req(37)], 10).out[0]!.transition).toBe('pluck'); // 10 samples later: same chord
    const g = new Fingering(boardOf('STUDIO FINGER'), SR);
    plan(g, [req(35)], 0);
    expect(plan(g, [req(37)], SR * 0.3, { ...opts, legato: 0 }).out[0]!.transition).toBe('pluck');
  });

  it('a guitar hand plucks with the thumb on the bass strings and i m a above (§10.11)', () => {
    const f = new Fingering(boardOf('CEDAR NYLON'), SR);
    const { out } = plan(f, [req(40), req(55), req(59), req(64)], 0); // E2 G3 B3 E4
    expect(out.map((a) => a.finger)).toEqual([0, 1, 2, 3]);
  });

  it('a bassist alternates index and middle, and rakes across to a lower string with the same finger', () => {
    const f = new Fingering(boardOf('STUDIO FINGER'), SR);
    const a = plan(f, [req(43)], 0).out[0]!.finger; // G string
    f.release(43, SR * 0.2);
    const b = plan(f, [req(43)], SR * 0.25).out[0]!.finger;
    expect(a).not.toBe(b);
    f.release(43, SR * 0.45);
    const c = plan(f, [req(38)], SR * 0.5).out[0]!.finger; // down to the D string: a rake
    expect(c).toBe(b);
  });

  it('strums alternate down and up while chords keep coming, and start down after a pause', () => {
    const f = new Fingering(boardOf('STEEL FOLK'), SR);
    expect(f.strumDirection(0, 0, 0)).toBe(true);
    expect(f.strumDirection(0, 0, SR * 0.25)).toBe(false);
    expect(f.strumDirection(0, 0, SR * 0.5)).toBe(true);
    expect(f.strumDirection(0, 0, SR * 3)).toBe(true);
    expect(f.strumDirection(2, 0, SR * 3.2)).toBe(false); // written UP
  });
});
