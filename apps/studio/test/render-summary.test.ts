import { beforeEach, describe, expect, it, vi } from 'vitest';
import { contextOf, emptyProject, RETURN_A, SAMPLE_RATE } from '@wubl/engine';
import { song } from './agent-session.ts';
import { runTool } from '../src/agent/tools.ts';
import { summariseFresh } from '../src/analysis/render-summary.ts';
import * as jobs from '../src/audio/render-worker.ts';
import { clearRenderCache, summarise, type Render } from '../src/ears.ts';

const tone = () => Float32Array.from({ length: SAMPLE_RATE }, (_, i) => 0.1 * Math.sin(Math.floor(i / 2) * 0.04));

function passage(): Render {
  const p = emptyProject();
  return {
    id: 'a', label: 'verse', at: 1, sampleRate: SAMPLE_RATE, bpm: p.bpm, firstBar: 2, ms: 14, loop: false,
    master: tone(), bars: [0, SAMPLE_RATE / 2], performance: [], notRunning: [],
    project: { ...p, tracks: p.tracks.map((t, i) => i === 1 ? { ...t, group: true } : t) },
    stems: [
      { chain: 0, name: 'Lead', pcm: tone() },
      { chain: 1, name: 'Group', pcm: tone() },
      { chain: RETURN_A, name: 'Verb', pcm: tone() },
    ],
  };
}

function session() {
  const s = song();
  Object.assign(s.studio, { health: () => [] });
  const render = vi.mocked(s.studio.renderBuffers).mockImplementation(async () => ({
    frames: SAMPLE_RATE / 2, bodyFrames: SAMPLE_RATE / 2, sampleRate: SAMPLE_RATE,
    pcm: [tone()], skipped: [], reports: [],
  }));
  return { s, render };
}

describe('analysis of a retained render', () => {
  beforeEach(clearRenderCache);

  it('sends only analysis data, keeps bus roles, and reuses measurements with a new brief', async () => {
    const analyse = vi.spyOn(jobs, 'analyseRender').mockImplementation(async input => summariseFresh(structuredClone(input)));
    const r = passage();
    const first = await summarise(r);
    const input = analyse.mock.calls[0]![0];
    expect(input).not.toHaveProperty('project');
    expect(input).not.toHaveProperty('performance');
    expect(input.stems.map(t => t.bus)).toEqual([false, true, true]);
    expect(first.image.map(t => t.name)).toEqual(['1 Lead']);
    expect(first.assessment.context.against.kind).toBe('general');
    const brief = { targets: { lufs: { max: -15 } } };
    const reused = await summarise({ ...r, id: 'b', label: 'new', ms: 0, project: { ...r.project, context: { brief } } });
    expect(reused).toMatchObject({ id: 'b', label: 'new', renderMs: 0, assessment: { context: { against: { kind: 'targets' } } } });
    expect(reused.spectrum).toBe(first.spectrum);
    expect(analyse).toHaveBeenCalledOnce();
    await expect(summarise(r, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('does not cache a cancelled job or detach the original when a caller retries', async () => {
    const controller = new AbortController();
    const analyse = vi.spyOn(jobs, 'analyseRender').mockImplementationOnce(async (_, signal) => {
      controller.abort();
      signal?.throwIfAborted();
      throw new Error('missing signal');
    });
    const r = passage();
    await expect(summarise(r, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect((await summarise(r)).stems).toHaveLength(3);
    expect(analyse).toHaveBeenCalledTimes(2);
    expect(r.master).toHaveLength(SAMPLE_RATE);
    expect(r.stems[0]?.pcm).toHaveLength(SAMPLE_RATE);
  });

  const requests = [
    ['render_preview', { range: { bars: [2, 2] } }],
    ['objective', { action: 'start', goal: 'lift', evaluate: ['contrast'], range: { bars: [2, 2] } }],
  ] as const;

  it.each(requests)('cancels %s during analysis before publishing the result or rendering a second range', async (name, args) => {
    const { s, render } = session();
    const controller = new AbortController();
    vi.spyOn(jobs, 'analyseRender').mockImplementationOnce(async (input, signal) => {
      controller.abort();
      signal?.throwIfAborted();
      return summariseFresh(input);
    });
    const result = await runTool(s, name, args, controller.signal);
    expect(result).toEqual({ ok: false, error: name + ' cancelled' });
    expect(render).toHaveBeenCalledOnce();
    expect(render.mock.calls[0]?.[4]?.signal).toBe(controller.signal);
    expect(s.ears).toBeNull();
    expect(contextOf(s.project).objectives).toBeUndefined();
  });

  it.each(requests)('does not publish %s data into a newly opened song', async (name, args) => {
    const { s, render } = session();
    vi.spyOn(jobs, 'analyseRender').mockImplementationOnce(async input => {
      vi.spyOn(s, 'projectEpoch', 'get').mockReturnValue(1);
      return summariseFresh(input);
    });
    const result = await runTool(s, name, args);
    if (name === 'objective') expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/song changed/) });
    else expect(result.ok).toBe(true);
    expect(render).toHaveBeenCalledOnce();
    expect(s.ears).toBeNull();
    expect(contextOf(s.project).objectives).toBeUndefined();
  });

  it('uses the same project for both passages and the saved iteration when the song changes during analysis', async () => {
    const { s, render } = session();
    const start = await runTool(s, 'objective', { action: 'start', goal: 'lift', evaluate: ['contrast'], range: { bars: [2, 2] } });
    expect(start.ok).toBe(true);
    s.setBpm(125);
    const project = s.project;
    vi.spyOn(jobs, 'analyseRender').mockImplementationOnce(async input => {
      s.setBpm(131);
      return summariseFresh(input);
    });
    const result = await runTool(s, 'objective', { action: 'iterate', note: 'new tempo' });
    expect(result.ok).toBe(true);
    expect(render).toHaveBeenCalledTimes(4);
    expect(render.mock.calls.at(-1)?.[4]?.project).toBe(project);
    expect(contextOf(s.project).objectives?.[0]?.iterations[0]?.project?.bpm).toBe(125);
    expect(s.project.bpm).toBe(131);
  });
});
