import { describe, expect, it } from 'vitest';
import { checkProject, emptyProject, normalizeObjective, normalizeProject, withContext, type Project } from '../src/index.ts';

const check = (p: unknown): Project | null => { const r = checkProject(p); return typeof r === 'string' ? null : r; };

describe('objectives in the project context', () => {
  const good = {
    id: 'obj-1', goal: 'more contrast into the chorus', preserve: ['main melody'], evaluate: ['contrast with preceding section'],
    max_iterations: 99, range: { bars: [9, 16] }, by: 'you', at: 5, status: 'open',
    criteria: [{ text: 'contrast with preceding section', probe: 'contrast_lu', better: 'up', unit: 'LU' }, { text: 'x', probe: 'y', better: 'sideways' }, { probe: 'no text' }],
    keep: [{ text: 'main melody', probe: 'notes:lead' }],
    baseline: { measures: { 'contrast with preceding section': 1.5, bad: 'NaN' }, project: emptyProject('base') },
    iterations: [{ n: 1, at: 6, note: 'drop the pad before', measures: { 'contrast with preceding section': 3 }, drift: { 'main melody': 0 }, judged: { feel: 'better, lands harder', bad: 3 }, project: { not: 'a project' } }],
  };

  it('normalizeObjective keeps what is valid and cleans the rest', () => {
    const o = normalizeObjective(good, check)!;
    expect(o.max_iterations).toBe(12);
    expect(o.range).toEqual({ bars: [9, 16] });
    expect(o.criteria).toEqual([{ text: 'contrast with preceding section', probe: 'contrast_lu', better: 'up', unit: 'LU' }, { text: 'x', probe: 'y' }]);
    expect(o.baseline.measures).toEqual({ 'contrast with preceding section': 1.5, bad: null });
    expect(o.baseline.project?.name).toBe('base');
    expect(o.iterations[0]!.judged).toEqual({ feel: 'better, lands harder' });
    expect(o.iterations[0]!.project).toBeUndefined();
    expect(normalizeObjective({ id: 'x' }, check)).toBeNull();
    expect(normalizeObjective('nope', check)).toBeNull();
  });

  it('round-trips through checkProject and normalizeProject, dropping bad objectives', () => {
    const p = withContext(emptyProject('song'), (c) => ({ ...c, objectives: [good, { id: 'bad' }, 7] as never }));
    const back = normalizeProject(check(JSON.parse(JSON.stringify(p)))!);
    const list = back.context?.objectives ?? [];
    expect(list.map((o) => o.id)).toEqual(['obj-1']);
    expect(list[0]!.goal).toBe('more contrast into the chorus');
    const again = normalizeProject(check(JSON.parse(JSON.stringify(back)))!);
    expect(again.context?.objectives).toEqual(list);
  });
});
