import { describe, expect, it, vi } from 'vitest';
import { song } from './agent-session.ts';
import { runTool, TOOLS } from '../src/agent/tools.ts';
import { RENDER_REASON as reason } from '../src/live-render.ts';

const refused = { ok: false, error: reason };

const actions: [string, Record<string, unknown>][] = [
  ['transport', { action: 'play' }],
  ['transport', { action: 'stop' }],
  ['transport', { action: 'launch_clip', track: 1, slot: 1 }],
  ['transport', { action: 'launch_scene', scene: 1 }],
  ['transport', { action: 'play_song' }],
  ['transport', { action: 'stop_clips' }],
  ['clip', { action: 'launch', track: 2, slot: 1 }],
  ['clip', { action: 'stop', track: 2, slot: 1 }],
  ['scene', { action: 'launch', scene: 1 }],
  ['track', { action: 'stop', track: 2 }],
  ['track', { action: 'back_to_timeline', track: 2 }],
  ['timeline', { action: 'back_to_timeline' }],
  ['play_notes', { track: 2, notes: [{ pitch: 60, length: 0.01 }] }],
  ['set_studio', { record: true, swing: 15 }],
  ['record', { action: 'arm', track: 2 }],
  ['record', { action: 'start', track: 2 }],
  ['module', { action: 'arm_live' }],
  ['module_health', { action: 'listen' }],
  ['get_levels', { audition: 60, track: 1 }],
  ['listen_live', {}],
  ['preview', { kind: 'poly' }],
  ['track', { action: 'freeze', track: 2 }],
  ['track', { action: 'bounce', what: 'clip', track: 2, slot: 1 }],
  ['project', { action: 'export_audio', mode: 'song' }],
  ['export_stems', { download: false }],
  ['render_preview', { fresh: true }],
  ['compare_audio', { variants: ['current', 'alt'] }],
  ['objective', { action: 'start', goal: 'louder', evaluate: ['level'] }],
  ['objective', { action: 'iterate' }],
  ['sound', { action: 'compare', track: 2 }],
];

function rendering() {
  const s = song();
  s.studio.onRender?.(0.42);
  return s;
}

describe('agent controls while the live modules render', () => {
  it.each(actions)('refuses %s %j before changing selection or asking for input', async (name, args) => {
    const s = rendering();
    const before = s.project;
    const arm = vi.spyOn(s, 'armLive').mockResolvedValue(true);
    expect(await runTool(s, name, args)).toEqual(refused);
    expect(arm).not.toHaveBeenCalled();
    expect(s.project).toBe(before);
    expect([s.track, s.scene, s.armed, s.rec]).toEqual([0, 0, null, false]);
    expect(s.history).toEqual([]);
  });

  it.each([['module', 'arm_live'], ['record', 'arm'], ['record', 'start']])(
    'rechecks %s.%s after a microphone prompt', async (name, action) => {
      const s = song();
      const answer = Promise.withResolvers<boolean>();
      const ask = vi.spyOn(s, 'armLive').mockReturnValue(answer.promise);
      const pending = runTool(s, name, { action, track: 2 });
      expect(ask).toHaveBeenCalledOnce();
      s.studio.onRender?.(0);
      answer.resolve(true);
      expect(await pending).toEqual(refused);
      expect(s.armed).toBeNull();
      expect(s.take).toBeNull();
    },
  );

  it('refuses a delayed attack without releasing a note that did not start', async () => {
    const s = song();
    const on = vi.spyOn(s, 'noteOn').mockImplementation(() => {});
    const off = vi.spyOn(s, 'noteOff').mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      const pending = runTool(s, 'play_notes', { notes: [{ pitch: 60, at: 1 }] });
      s.studio.onRender?.(0);
      await vi.advanceTimersByTimeAsync(2000);
      expect(await pending).toEqual(refused);
      expect(on).not.toHaveBeenCalled();
      expect(off).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('explains the render hold even if agent edits would also require permission', async () => {
    const s = rendering();
    s.agentMode = 'suggest';
    expect(await runTool(s, 'record', { action: 'arm', track: 2 })).toEqual(refused);
    expect(await runTool(s, 'set_studio', { swing: 15 })).toMatchObject({
      ok: false, error: expect.stringContaining('SUGGEST'),
    });
    s.agentMode = 'collaborate';
    vi.spyOn(s, 'proposalBlock').mockReturnValue('review pending proposals');
    expect(await runTool(s, 'track', { action: 'freeze', track: 1 })).toEqual(refused);
    expect(await runTool(s, 'set_studio', { swing: 15 })).toEqual({ ok: false, error: 'review pending proposals' });
  });

  it('still reads reports and looks up existing renders', async () => {
    const s = rendering();
    expect(await runTool(s, 'objective', { action: 'list' })).toMatchObject({ ok: true });
    const answer = await runTool(s, 'compare_audio', { a: 'missing', b: 'earlier' });
    expect(answer).toMatchObject({ ok: false, error: expect.stringContaining('no render "missing"') });
  });

  it('checks a batch again when a render starts between operations', async () => {
    const s = song();
    const before = s.project;
    const settings = TOOLS.find(t => t.name === 'set_studio')!;
    const edit = settings.run;
    vi.spyOn(settings, 'run').mockImplementationOnce((writer, input) => {
      const result = edit(writer, input);
      s.studio.onRender?.(0);
      return result;
    });
    const operations = [
      { tool: 'set_studio', input: { swing: 15 } },
      { tool: 'scene', input: { action: 'launch', scene: 1 } },
    ];
    expect(await runTool(s, 'batch_edit', { operations })).toMatchObject({
      ok: false, error: expect.stringContaining(reason),
    });
    expect(s.project.swing).toBe(before.swing);
    expect(s.history).toEqual([]);
  });

  it('permits other actions of the same tools and restores record as soon as the render ends', async () => {
    const s = rendering();
    const operations = [
      { tool: 'set_studio', input: { swing: 15 } },
      { tool: 'transport', input: { action: 'tempo', bpm: 105 } },
      { tool: 'track', input: { action: 'rename', track: 2, name: 'DRUMS' } },
    ];
    expect(await runTool(s, 'batch_edit', { operations })).toMatchObject({ ok: true });
    expect([s.project.swing, s.project.bpm, s.project.tracks[1]?.name]).toEqual([0.15, 105, 'DRUMS']);
    expect(s.history).toHaveLength(1);
    s.studio.onRender?.(null);
    expect(await runTool(s, 'set_studio', { record: true })).toMatchObject({ ok: true });
    expect(s.studio.scheduler.setRecording).toHaveBeenCalledWith(true);
  });
});
