import { afterEach, expect, it, vi } from 'vitest';
import { dispatch, editingSong, runTool } from './agent-dispatch.ts';
import { LevelWindow } from '../src/audio/levels.ts';
import { moduleHealth, reportXruns } from '../src/audio/health.ts';

afterEach(() => { vi.useRealTimers(); });

function monitor(kind: string) {
  const s = editingSong();
  const tap = { window: new LevelWindow(), close: vi.fn() };
  const id = 'lead';
  s.editTrack(0, track => ({ ...track, instrument: { id, kind, params: {} } }));
  Object.assign(s.studio, { openLevels: () => tap, horizonMs: 40 });
  Object.assign(s.studio.audio, { latency: .01 });
  async function listen(tool: string, extra: object = {}) {
    vi.useFakeTimers();
    const out = dispatch(s, tool, { track: 1, seconds: .25, ...extra });
    await vi.advanceTimersByTimeAsync(500);
    expect(tap.window.chainsDone).toBe(true);
    expect(tap.close).toHaveBeenCalledTimes(1);
    return (await out).result;
  }
  return { s, tap, id, listen };
}

it('distinguishes an exhausted audio restart from a stopped instrument needing recovery', async () => {
  const { s, id } = monitor('acid');
  const stopped = moduleHealth(id, undefined, {
    instanceId: id, track: 0, slot: 0, kind: 'acid', hello: null, status: 'stopped', error: 'render failed',
  }, 0, 2);
  Object.assign(s.studio, {
    audioError: 'output unavailable', health: () => [stopped], healthLog: [],
    xrunReport: () => reportXruns([], new Map(), 0, 40),
  });
  const reply = await dispatch(s, 'module_health', { action: 'check' });
  expect(reply.result).toMatchObject({
    audio: { engine: 'off', engine_error: 'output unavailable', xruns_per_second: 0 },
    modules: [{ module: 'acid', state: 'stopped', error: 'render failed', automatic_restarts: 2 }],
    next: 'module_health recover',
  });
  const recover = vi.fn<typeof s.studio.recover>().mockResolvedValueOnce([stopped]).mockResolvedValueOnce([]);
  s.studio.recover = recover;
  expect(await runTool(s, 'module_health', { action: 'recover', ids: [1] })).toMatchObject({
    ok: false, error: 'ids are module ids',
  });
  expect(recover).not.toHaveBeenCalled();
  const retry = await dispatch(s, 'module_health', { action: 'recover', ids: [id] });
  expect(recover).toHaveBeenCalledWith([id]);
  expect(retry.result).toMatchObject({
    ok: false, reloaded: [{ module: 'acid', where: 'track 1 chain 0', state: 'stopped', error: 'render failed' }],
    note: expect.stringContaining('1 still not running'),
  });
  const healthy = await dispatch(s, 'module_health', { action: 'recover' });
  expect(healthy.result).toMatchObject({ ok: true, reloaded: [], note: expect.stringContaining('nothing to recover') });
});

it('checks a silent instance against the same bundled instrument in a separate probe', async () => {
  const { s, tap, listen } = monitor('acid');
  tap.window.noteOns(0, 2);
  tap.window.meters([0], [0, 0]);
  const probeSource = vi.fn().mockResolvedValue({ ok: true, peak: .5 });
  Object.assign(s.studio, { healthOf: () => ({ title: 'acid', state: 'running' }), probeSource });
  const result = await listen('module_health', { action: 'listen', exercise: true });
  expect(probeSource).toHaveBeenCalledWith(expect.objectContaining({ address: 'acid' }), { exercise: true });
  expect(result).toMatchObject({ tracks: [{
    track: 1, notes_in: 2, verdict: 'renderer silent', quarantine: { makes_sound: true, peak_dbfs: -6 },
  }] });
});

it('never exercises a different publication for a stopped slot with a refused song copy', async () => {
  const address = '33570:' + 'c'.repeat(64) + ':torus';
  const { s, tap, id } = monitor(address);
  const refusedCopy = { address, reason: 'invalid signature' };
  s.editTrack(0, track => ({ ...track, instrument: { id, kind: address, params: {}, refusedCopy } }));
  tap.window.meters([0], [0, 0]);
  const probeSource = vi.fn();
  const bytes = vi.spyOn(s, 'moduleBytes');
  Object.assign(s.studio, { healthOf: () => ({ title: 'Torus', state: 'stopped' }), probeSource });
  vi.useFakeTimers();
  const result = runTool(s, 'module_health', { action: 'listen', track: 1, seconds: 0.25, exercise: true });
  await vi.advanceTimersByTimeAsync(500);
  expect(await result).toEqual({ ok: false, error: 'The copy saved with the song was refused. invalid signature' });
  expect(tap.close).toHaveBeenCalledOnce();
  expect(bytes).not.toHaveBeenCalled();
  expect(probeSource).not.toHaveBeenCalled();
});

it('identifies the loaded module while its live hello is unavailable and locates silence after the strip', async () => {
  const address = '33570:' + 'c'.repeat(64) + ':torus';
  const { s, tap, id, listen } = monitor(address);
  s.loaded = [{ address, title: 'Torus', role: 'instrument' }];
  Object.assign(s.studio, { helloOfKind: () => undefined, deviceInfos: () => [{ instanceId: id, status: 'streaming' }] });
  const peak = Float32Array.of(.5, -.5);
  tap.window.noteOns(0, 1);
  tap.window.stage(0, 0, peak);
  tap.window.output(0, peak);
  tap.window.meters([.25], [0, 0]);
  const result = await listen('get_levels');
  expect(result).toMatchObject({
    tracks: [{ stages: [{ title: 'Torus', peak_db: -6 }], pre_fader_db: -6, post_fader_db: -12 }],
    master: { out_db: { left: null, right: null } }, note: expect.stringContaining('master output is silent'),
  });
});
