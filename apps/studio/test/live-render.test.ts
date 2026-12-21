import { describe, expect, it, vi } from 'vitest';
import { emptyClip } from '@wubl/engine';
import { RENDER_REASON } from '../src/live-render.ts';
import { song } from './agent-session.ts';

describe('the live render hold', () => {
  it('distinguishes musical edits from labels, colours, view choices and the brief', () => {
    const s = song();
    s.setClip(0, 0, emptyClip());
    s.studio.onRender!(0);
    expect(s.liveRender).toBe(true);
    expect(s.exportProgress).toBeNull();
    s.studio.onRender!(0.416);
    expect(s.renderPercent).toBe(42);
    s.renameTrack(0, 'Drums');
    s.renameClip('Break');
    s.setTrackColor(0, '#ffffff');
    s.editTrack(0, t => ({ ...t, editor: 'steps' }));
    s.edit(p => ({ ...p, name: 'Evening' }));
    expect(s.renderEdited).toBe(false);
    s.editTrack(0, t => ({ ...t, hpf: 80 }));
    expect(s.renderEdited).toBe(true);
    s.studio.onRender!(0.7);
    expect(s.renderEdited).toBe(true);
    expect(s.renderBlocks()).toBe(true);
    expect(s.status).toBe(RENDER_REASON);
    s.studio.onRender!(null);
    expect(s.liveRender).toBe(false);
    expect(s.renderBlocks()).toBe(false);
    expect(s.renderEdited).toBe(false);
    expect(s.status).toBe('');
  });

  it('counts undo during a render and leaves an unrelated status alone on release', () => {
    const s = song();
    s.setClip(0, 0, emptyClip());
    s.studio.onRender!(0);
    s.undo();
    expect(s.renderEdited).toBe(true);
    s.status = 'clip copied';
    s.studio.onRender!(null);
    expect(s.status).toBe('clip copied');
    s.studio.onRender!(0);
    expect(s.renderEdited).toBe(false);
  });

  it('rechecks the hold if microphone permission arrives after a render begins', async () => {
    const s = song();
    const mic = Promise.withResolvers<boolean>();
    vi.spyOn(s, 'armLive').mockReturnValue(mic.promise);
    const recording = s.recordTake(0, 0);
    expect(s.armLive).toHaveBeenCalledOnce();
    s.studio.onRender!(0);
    mic.resolve(true);
    expect(await recording).toMatchObject({ ok: false, reason: RENDER_REASON });
    expect(s.take).toBeNull();
  });
});
