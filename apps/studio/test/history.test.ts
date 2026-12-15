import { describe, expect, it } from 'vitest';
import { emptyClip, emptyProject, type Project } from '@wubl/engine';
import { describeChange, historyRows, type Step } from '../src/history.ts';

const base = (): Project => {
  const p = emptyProject('t');
  return { ...p, tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, name: 'KIT', instrument: { id: 'd1', kind: 'drums', params: { tone: 0.5 } }, slots: t.slots.map((c, r) => (r === 0 ? emptyClip('A1', 1) : c)) } : t)) };
};
const withTrack = (p: Project, f: (t: Project['tracks'][number]) => Project['tracks'][number]): Project => ({ ...p, tracks: p.tracks.map((t, i) => (i === 0 ? f(t) : t)) });

describe('history labels', () => {
  it('names the change in the musician\'s words', () => {
    const p = base();
    expect(describeChange(p, { ...p, bpm: 128 })).toBe('tempo 128 BPM');
    expect(describeChange(p, withTrack(p, (t) => ({ ...t, mute: true })))).toBe('mute KIT');
    expect(describeChange(p, withTrack(p, (t) => ({ ...t, volume: -12 })))).toBe('volume KIT -12.0 dB');
    expect(describeChange(p, withTrack(p, (t) => ({ ...t, instrument: { ...t.instrument!, params: { tone: 0.7 } } })))).toBe('drums tone · KIT');
    expect(describeChange(p, withTrack(p, (t) => ({ ...t, effects: [{ id: 'e', kind: 'fx-delay', params: {} }] })))).toBe('add fx-delay · KIT');
    const notes = withTrack(p, (t) => ({ ...t, slots: t.slots.map((c, r) => (r === 0 && c ? { ...c, notes: [{ tick: 0, dur: 240, pitch: 36, vel: 0.8 }] } : c)) }));
    expect(describeChange(p, notes)).toBe('add 1 note · A1');
    const vel = withTrack(notes, (t) => ({ ...t, slots: t.slots.map((c, r) => (r === 0 && c ? { ...c, notes: c.notes.map((n) => ({ ...n, vel: 0.3 })) } : c)) }));
    expect(describeChange(notes, vel)).toBe('velocity · A1');
  });
});

describe('history rows', () => {
  it('lists past, current and future in order', () => {
    const p = base();
    const st = (label: string): Step => ({ before: p, after: p, label, actor: 'you', at: 0 });
    const rows = historyRows([st('a'), st('b')], [st('d'), st('c')]);
    expect(rows.map((r) => `${r.label}:${r.state}`)).toEqual(['a:past', 'b:current', 'c:future', 'd:future']);
    expect(rows.map((r) => r.index)).toEqual([0, 1, 2, 3]);
  });
});
