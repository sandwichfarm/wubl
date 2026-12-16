import { describe, expect, it } from 'vitest';
import { emptyClip, emptyProject, TICKS_PER_BAR, type Objective, type Project } from '@wubl/engine';
import { criterionProbe, driftOf, kept, precedingBars, preserveProbe } from '../src/objectives.ts';
import { report } from '../src/objectives.ts';

function song(leadPitches = [60, 62, 64, 67]): Project {
  const p = emptyProject('obj');
  const lead = { ...emptyClip('HOOK'), notes: leadPitches.map((pitch, i) => ({ tick: i * (TICKS_PER_BAR / 4), dur: TICKS_PER_BAR / 4, pitch, vel: 0.8 })) };
  const bass = { ...emptyClip('ROOT'), notes: [{ tick: 0, dur: TICKS_PER_BAR, pitch: 36, vel: 0.9 }] };
  const tracks = p.tracks.map((t, i) => (i === 0 ? { ...t, name: 'LEAD', slots: t.slots.map((s, j) => (j === 0 ? lead : s)) } : i === 1 ? { ...t, name: 'BASS', slots: t.slots.map((s, j) => (j === 0 ? bass : s)) } : t));
  return { ...p, tracks };
}

describe('objectives: probes', () => {
  it('criteria map to probes and directions', () => {
    expect(criterionProbe('contrast with preceding section')).toMatchObject({ probe: 'contrast', direction: 'increase' });
    expect(criterionProbe('transient clarity')).toMatchObject({ probe: 'crest', direction: 'increase', from: 'wording' });
    expect(criterionProbe('low-frequency separation')).toMatchObject({ probe: 'low_masking', direction: 'decrease' });
    expect(criterionProbe('stereo expansion')).toMatchObject({ probe: 'width', direction: 'increase' });
    expect(criterionProbe('emotional honesty')).toEqual({ text: 'emotional honesty', probe: 'judged' });
  });

  it('preserve items map to watchers', () => {
    expect(preserveProbe('main melody').probe).toMatch(/^notes:/);
    expect(preserveProbe('bass character').probe).toMatch(/^sound:/);
    expect(preserveProbe('overall darkness')).toMatchObject({ probe: 'centroid', direction: 'preserve', better: 'down' });
    expect(preserveProbe('the vibe').probe).toBe('judged');
  });
});

describe('objectives: drift and keeping', () => {
  const keep = [preserveProbe('main melody'), preserveProbe('bass character')];

  it('nothing changed: no drift', () => {
    const a = song();
    const d = driftOf(keep, a, structuredClone(a), {}, {});
    expect(d).toEqual({ 'main melody': 0, 'bass character': 0 });
  });

  it('changing the lead notes moves the melody, not the bass', () => {
    const a = song(), b = song([60, 62, 65, 67]);
    const fixIds = { ...b, tracks: b.tracks.map((t, i) => ({ ...t, id: a.tracks[i]!.id })) };
    const d = driftOf(keep, a, fixIds, {}, {});
    expect(d['main melody']).toBeGreaterThan(0);
    expect(d['bass character']).toBe(0);
  });

  it('kept() reads a drift', () => {
    expect(kept('notes', 0)).toBe(true);
    expect(kept('notes', 0.25)).toBe(false);
    expect(kept('centroid', 8)).toBe(true);
    expect(kept('centroid', -12)).toBe(true); // darker still keeps darkness
    expect(kept('centroid', 12)).toBe(false);
    expect(kept('loudness', 0.5)).toBe(true);
    expect(kept('loudness', 1.5)).toBe(false);
    expect(kept('tempo', 0)).toBe(true);
    expect(kept('notes', null)).toBeNull();
  });

  it('precedingBars gives the same length just before', () => {
    expect(precedingBars(song(), { bars: [9, 16] })).toEqual([1, 8]);
    expect(precedingBars(song(), { bars: [1, 4] })).toBeNull();
  });
});

describe('objectives: report', () => {
  it('compares the last iteration with the baseline in the goal’s direction', () => {
    const o: Objective = {
      id: 'obj-1', goal: 'make the drop hit harder', preserve: ['main melody'], evaluate: ['transient clarity', 'low-frequency separation'],
      max_iterations: 4, by: 'agent', at: 0, status: 'open',
      criteria: [criterionProbe('transient clarity'), criterionProbe('low-frequency separation')],
      keep: [preserveProbe('main melody')],
      baseline: { measures: { 'transient clarity': 10, 'low-frequency separation': 0.5 } },
      iterations: [
        { n: 1, at: 1, note: 'shorter kick', measures: { 'transient clarity': 11, 'low-frequency separation': 0.6 }, drift: { 'main melody': 0 } },
        { n: 2, at: 2, note: 'side-chain bass', measures: { 'transient clarity': 12.5, 'low-frequency separation': 0.3 }, drift: { 'main melody': 0 } },
      ],
    };
    const r = report(o);
    const [tc, lf] = r.criteria as { vs_baseline: number; vs_previous: number; reading: string }[];
    expect(tc!.vs_baseline).toBe(2.5);
    expect(tc!.vs_previous).toBe(1.5);
    expect(tc!.reading).toMatch(/^moved the asked way/);
    expect(lf!.vs_baseline).toBe(-0.2);
    expect(lf!.reading).toMatch(/^moved the asked way/);
    expect(r.preserve[0]).toMatchObject({ item: 'main melody', drift: 0, kept: true });
    expect(r.iterations_used).toBe(2);
  });
});

describe('objectives: finding the melody', () => {
  it('falls back to the highest pitched track when nothing is named lead or melody', async () => {
    const { trackFor } = await import('../src/objectives.ts');
    const p = emptyProject();
    const notes = (base: number) => [0, 1, 2, 3, 4].map((i) => ({ tick: i * 960, dur: 480, pitch: base + i, vel: 0.8 }));
    const tracks = p.tracks.map((t, i) => (i === 0 ? { ...t, name: 'A', instrument: { id: 'a', kind: 'poly', params: {} }, slots: t.slots.map((c, j) => (j ? c : { ...emptyClip('x', 1), notes: notes(40) })) }
      : i === 1 ? { ...t, name: 'B', instrument: { id: 'b', kind: 'poly', params: {} }, slots: t.slots.map((c, j) => (j ? c : { ...emptyClip('y', 1), notes: notes(72) })) } : t));
    expect(trackFor({ ...p, tracks } as Project, 'lead melody hook motif topline')?.name).toBe('B');
  });
});

describe('objectives: judgements', () => {
  it('reports by-ear judgements on measured criteria and preserve items too', async () => {
    const { report } = await import('../src/objectives.ts');
    const o = { id: 'o', goal: 'g', preserve: ['main melody'], evaluate: ['transient clarity'], max_iterations: 4, by: 'agent', at: 0, status: 'open',
      criteria: [{ text: 'transient clarity', probe: 'crest_db', better: 'up' }], keep: [{ text: 'main melody', probe: 'notes:lead' }],
      baseline: { measures: { 'transient clarity': 9 } },
      iterations: [{ n: 1, at: 0, note: 'x', measures: { 'transient clarity': 10 }, drift: { 'main melody': 0 }, judged: { 'transient clarity': 'better: snappier', 'main melody': 'same' } }] } as unknown as Objective;
    const r = report(o);
    expect(r.criteria[0]).toMatchObject({ judgements: ['better: snappier'] });
    expect(r.preserve[0]).toMatchObject({ judgements: ['same'] });
  });
});

