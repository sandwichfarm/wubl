import { expect, it } from 'vitest';
import { emptyProject, TICKS_PER_BAR as BAR, type Objective } from '@wubl/engine';
import { advise, criterionProbe, driftOf, precedingBars, preserveProbe } from '../src/objectives.ts';

it('reads tonal intent without overriding explicit instructions', () => {
  expect(criterionProbe('warm tone')).toMatchObject({ probe: 'centroid', direction: 'decrease', from: 'wording' });
  expect(criterionProbe('brightness')).toMatchObject({ probe: 'centroid', direction: 'increase', from: 'wording' });
  expect(criterionProbe('preserve brightness')).toMatchObject({ direction: 'preserve' });
});

it('compares named sections in song order, including partial bars', () => {
  const sections = [
    { id: 'b', name: 'Chorus', startTick: BAR * 4, lengthTicks: BAR * 4 },
    { id: 'a', name: 'Verse', startTick: BAR / 2, lengthTicks: BAR * 3 },
  ];
  const p = { ...emptyProject(), context: { sections } };
  expect(precedingBars(p, { section: 'CHORUS' })).toEqual([1, 4]);
  expect(precedingBars(p, { section: 'Verse' })).toBeNull();
  expect(precedingBars(p, { section: 'Bridge' })).toBeNull();
  expect(sections[0]!.id).toBe('b');
});

it('leaves a missing bass part and a subjective goal unmeasured', () => {
  const p = emptyProject();
  const keep = ['bass line', 'the feeling', 'tempo'].map(preserveProbe);
  expect(driftOf(keep, p, { ...p, bpm: p.bpm + 5 }, {}, {})).toEqual({
    'bass line': null, 'the feeling': null, tempo: 5,
  });
});

it('counts progress heard by ear even when the measured change is below the noise floor', () => {
  const evaluate = ['brightness', 'the feeling'];
  const measures = { brightness: 1500 };
  const goal = (feeling: string): Objective => ({
    id: 'lift', goal: 'lift the chorus', by: 'you', at: 0, status: 'open', patience: 1, max_iterations: 3,
    evaluate, criteria: evaluate.map(criterionProbe), preserve: [], keep: [], baseline: { measures },
    iterations: [{ n: 1, at: 1, note: 'new voicing', measures, drift: {}, judged: { 'the feeling': feeling } }],
  });
  expect(advise(goal('same')).advice.join(' ')).toContain('measurement noise');
  expect(advise(goal('better: more open')).advice.join(' ')).not.toContain('measurement noise');
});
