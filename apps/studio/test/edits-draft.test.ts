import { describe, expect, it, vi } from 'vitest';
import { emptyClip, newRegion } from '@wubl/engine';
import { song } from './agent-session.ts';
import { obj, type AgentTool } from '../src/agent/args.ts';
import { dryRunner, isDryRun } from '../src/agent/dry-run.ts';

function operation(name: string, run: AgentTool['run']): AgentTool {
  return { name, description: 'Exercise a single draft operation.', inputSchema: obj({}), run };
}

describe('draft isolation', () => {
  it('initializes playback from the draft even when the live project changed before first use', () => {
    const s = song(), initial = s.project;
    const run = dryRunner(s);
    s.edit(p => ({ ...p, bpm: p.bpm + 1 }));
    expect(s.project).not.toBe(initial);
    run(operation('clip', draft => {
      const scheduler = draft.studio.scheduler;
      expect(scheduler.project).toBe(initial);
      expect(scheduler).not.toBe(s.studio.scheduler);
      expect(draft.studio.scheduler).toBe(scheduler);
    }), {});
  });

  it('uses its own scheduler, selection, local flash and edit head', async () => {
    const s = song(), initial = s.project;
    const run = dryRunner(s);
    const clip = emptyClip('INDEPENDENT');
    const region = { ...newRegion(0, 0, 120), clip };
    const handler = vi.fn();
    const previous = s.studio.onMidi;
    await run(operation('clip', async draft => {
      expect(isDryRun(draft)).toBe(true);
      expect(draft.studio.scheduler).not.toBe(s.studio.scheduler);
      await draft.studio.resume();
      expect(await draft.studio.enableLive()).toBe(true);
      draft.studio.onMidi = handler;
      expect(draft.studio.onMidi).toBe(handler);
      expect(draft.selectedRegion).toBeNull();
      expect(draft.selectedClip).toBeNull();
      expect(draft.hasTimeline).toBe(false);
      expect(draft.meter.bar(0)).toBe(1);
      expect(draft.chain).toBe(0);
      draft.bus = 8;
      expect(draft.chain).toBe(8);
      draft.track = 1;
      expect(draft.bus).toBeNull();
      draft.edit(p => p);
      draft.swapProject(p => ({
        ...p, arrangement: {
          ...draft.arrangement,
          lanes: draft.arrangement.lanes.map((lane, i) => i === 1 ? [region] : lane),
        },
      }));
      draft.flash('local feedback');
    }), {});
    run(operation('clip', draft => {
      expect(draft.status).toBe('local feedback');
      expect(draft.hasTimeline).toBe(true);
      expect(draft.studio.scheduler.project).toBe(draft.project);
      draft.region = { track: 1, id: region.id };
      expect(draft.selectedRegion).toBe(region);
      expect(draft.selectedClip).toBe(clip);
      draft.region = { track: 1, id: 'missing' };
      expect(draft.selectedRegion).toBeNull();
    }), {});
    expect(isDryRun(s)).toBe(false);
    expect(s.project).toBe(initial);
    expect(s.studio.onMidi).toBe(previous);
    expect(s.status).not.toBe('local feedback');
    expect(s.history).toEqual([]);
  });

  it.each([
    ['track', { action: 'bounce' }],
    ['layout', { save: 'new' }],
    ['layout', { delete: 'old' }],
    ['delegate', { action: 'assign' }],
    ['sound', { action: 'preview', play: true }],
  ] as const)('blocks external %s actions before calling their handlers', (name, args) => {
    const run = dryRunner(song());
    const handler = vi.fn();
    expect(() => run(operation(name, handler), args)).toThrow(/dry run/);
    expect(handler).not.toHaveBeenCalled();
  });

  it('retains the original non-Error cause and rolls back only project data', async () => {
    const s = song(), initial = s.project;
    const failure = { reason: 'abort' };
    await expect(s.transact(writer => {
      writer.sound.focus = 'commission';
      writer.renameTrack(0, 'pending');
      throw failure;
    }, { atomic: true })).rejects.toBe(failure);
    expect(s.sound.focus).toBe('commission');
    expect(s.project).toBe(initial);
    expect(s.history).toEqual([]);
  });
});
