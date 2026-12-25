import { afterEach, expect, it, vi } from 'vitest';
import { emptyClip, SAMPLE_RATE as STORE_RATE } from '@wubl/engine';
import { song } from './agent-session.ts';
import { RenderError, SAMPLE_RATE } from '../src/audio/studio.ts';
import { getSample, resetSampleMemory } from '../src/samples.ts';

// Simulate a render backend at 44.1 kHz. The sample library stays at 48 kHz.
vi.mock('../src/audio/backend.ts', async original => ({
  ...await original<typeof import('../src/audio/backend.ts')>(), SAMPLE_RATE: 44100,
}));

afterEach(() => {
  vi.useRealTimers();
  resetSampleMemory();
});

function arrangement() {
  const s = song();
  s.addDevice('poly');
  s.placeTimelineClip(0, 0, emptyClip('KEYS'));
  return s;
}

function interrupted(error: 'render_timeout' | 'cancelled') {
  return new RenderError(error, {
    ok: false, error, render_id: 'freeze', stage: 'rendering', timeout_ms: 5000, retryable: error === 'render_timeout',
    progress: {
      rendered_frames: 512, total_frames: SAMPLE_RATE, last_completed_block: 0,
      outstanding_blocks: 1, elapsed_ms: 5200, last_response_ms_ago: 5100,
    },
  });
}

it('retries a stalled freeze once and reports recovery of its sidechain without committing audio', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const s = arrangement();
  s.addDevice('drums', 1);
  s.setSidechain(0, 1);
  const original = s.project;
  const render = vi.mocked(s.studio.renderBuffers).mockRejectedValue(interrupted('render_timeout'));
  const loading = { kind: 'drums', track: 1, state: 'loading' };
  s.studio.health = vi.fn().mockReturnValueOnce([loading]).mockReturnValueOnce([loading]).mockReturnValue([]);
  const pending = s.freeze(0);
  await vi.advanceTimersByTimeAsync(100);
  expect(await pending).toMatchObject({
    ok: false, diagnostic: {
      error: 'render_timeout', attempts: 2, track: 1, rendered_tracks: [1, 2],
      recovery: { attempted: true, live_engine_healthy: true, project_restored: true },
    },
  });
  expect(render).toHaveBeenCalledTimes(2);
  expect(s.project).toBe(original);
  expect(s.freezing).toBeNull();
  expect(s.exportProgress).toBeNull();
});

it('cancels the active freeze without starting another render', async () => {
  const s = arrangement(), original = s.project;
  s.studio.health = () => [];
  const render = vi.mocked(s.studio.renderBuffers).mockImplementation(() => new Promise((_resolve, reject) => {
    s.studio.cancelRender = () => { reject(interrupted('cancelled')); return true; };
  }));
  const pending = s.freeze(0);
  await Promise.resolve();
  expect(s.freezing).toBe(s.selectedTrack.id);
  expect(s.cancelRender()).toBe(true);
  expect(await pending).toMatchObject({ ok: false, diagnostic: { error: 'cancelled', attempts: 1 } });
  expect(render).toHaveBeenCalledOnce();
  expect(s.project).toBe(original);
  expect(s.freezing).toBeNull();
});

it('locks frozen clips and preserves stereo duration when flattening into a different sample rate', async () => {
  const s = arrangement();
  const frames = SAMPLE_RATE / 100;
  const stereo = Float32Array.from({ length: 2 * frames }, (_, i) => i % 2 ? -0.5 : 0.25);
  vi.mocked(s.studio.renderBuffers).mockResolvedValue({
    pcm: [stereo], frames, bodyFrames: frames, sampleRate: SAMPLE_RATE, skipped: [], reports: [],
  });
  expect(await s.freeze(0)).toMatchObject({ ok: true, frames: 441 });
  const frozen = s.project;
  s.setClip(0, 0, emptyClip());
  expect(s.status).toContain('unfreeze');
  expect(s.project).toBe(frozen);
  const flat = await s.flatten(0);
  if (!flat.ok) throw new Error(flat.reason);
  const pcm = await getSample(flat.sample);
  expect(pcm).toHaveLength(2 * STORE_RATE / 100);
  expect(pcm?.slice(100, 102)).toEqual(Float32Array.of(0.25, -0.5));
  expect(s.selectedTrack.slots[0]?.audio).toMatchObject({ frames: 480, sample: flat.sample });
  s.undo();
  expect(s.project).toBe(frozen);
});
