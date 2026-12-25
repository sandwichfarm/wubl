import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyProject, NO_LATENCY, RINGS } from '@wubl/engine';
import { BLOCK_MS, moduleHealth, moduleProblem, SLOW_SHARE } from '../src/audio/health.ts';
import { WATCHDOG_MS } from '../src/audio/module-router.ts';
import { Studio } from '../src/audio/studio.ts';
import type { ChainJob, Session } from '../src/audio/sessions.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function processor(): Session {
  const instanceId = 'lifecycle';
  return {
    info: { instanceId, kind: 'poly', track: 0, slot: 0, status: 'streaming', hello: null },
    handle: {
      instanceId, hash: '', frame: {} as HTMLIFrameElement,
      send: vi.fn(), onMessage: vi.fn(), onClosed: vi.fn(), close: vi.fn(),
    },
    ready: true, encoding: 'f32', sent: new Set(), outstanding: 1, lastReply: 0,
    blocks: 0, lastBlockAt: 0, msAvg: 0, msPeak: 0, slowSince: null,
  };
}

function fixture() {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('AudioContext', class {});
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const p = emptyProject();
  const s = processor();
  const id = s.info.instanceId;
  const track = { ...p.tracks[0]!, instrument: { id, kind: s.info.kind, params: {} } };
  const studio = new Studio({ ...p, tracks: [track] }, {} as HTMLElement);
  vi.spyOn(studio, 'pushGains').mockImplementation(() => undefined);
  studio.devices.set(id, s);
  return { studio, s, track, id };
}

function job(t0: number): ChainJob {
  return { t0, track: 0, frames: 512, playing: true, bpm: 120, fxEvents: [], effects: [], stage: 0, direct: false, lat: NO_LATENCY };
}

describe('module health in the live and offline routers', () => {
  it.each([0, 1])('starts the reply deadline on demand after idle with %i sink requests', (inSink) => {
    const { studio, s } = fixture();
    s.outstanding = s.sinkOutstanding = inSink;
    const send = (t0: number) => studio['sendRender'](s, { t0, frames: 512, events: [], bpm: 120, playing: true });
    const now = vi.spyOn(performance, 'now').mockReturnValue(3000);
    const inspect = (at: number) => moduleProblem(s, at, WATCHDOG_MS, 80);

    send(0);
    expect(inspect(3080)).toBeUndefined();
    expect(s.info.status).toBe('streaming');
    expect(s.lastBlockAt).toBe(0);
    now.mockReturnValue(3100);
    send(512);
    expect(inspect(3100)).toBeUndefined();
    expect(s.info.status).toBe('starved');
    expect(inspect(4501)).toBe('no audio for 1501 ms');

    studio['received'](s, 0, 1, 4550);
    studio['received'](s, 512, 1, 4560);
    now.mockReturnValue(8000);
    send(1024);
    expect(inspect(8010)).toBeUndefined();
    expect(s.info.status).toBe('streaming');
    expect(s.lastBlockAt).toBe(4560);
  });

  it('distinguishes worker-only stages from independently requested audio', () => {
    const s = processor();
    s.slowSince = 1;
    const inspect = (now: number) => moduleProblem(s, now, WATCHDOG_MS, 80);
    s.ready = false;
    expect(inspect(8000)).toBeUndefined();
    s.ready = true;
    s.info.status = 'stopped';
    expect(inspect(8000)).toBeUndefined();
    s.info.status = 'streaming';
    s.outstanding = 0;
    expect(inspect(8000)).toBeUndefined();
    expect(s.slowSince).toBe(1);
    s.outstanding = s.sinkOutstanding = 1;
    expect(inspect(8000)).toBeUndefined();
    expect(s.slowSince).toBeNull();
    s.outstanding = 2;
    expect(inspect(80)).toBeUndefined();
    expect(s.info.status).toBe('streaming');
    expect(inspect(80.25)).toBeUndefined();
    expect(s.info.status).toBe('starved');
    expect(inspect(1500)).toBeUndefined();
    expect(inspect(1500.5)).toBe('no audio for 1501 ms');
  });

  it('requires 33 completed blocks and more than five uninterrupted seconds above budget', () => {
    const s = processor();
    s.sinkOutstanding = 1;
    s.msAvg = 9.25;
    s.blocks = 32;
    const inspect = (now: number) => moduleProblem(s, now, WATCHDOG_MS, 40);
    expect(inspect(500)).toBeUndefined();
    expect(s.slowSince).toBeNull();
    s.blocks++;
    expect(inspect(501)).toBeUndefined();
    expect(s.slowSince).toBe(501);
    expect(inspect(5501)).toBeUndefined();
    expect(inspect(5501.001)).toBe('too slow: 9.3 ms to render each 10.7 ms block (more than 75% of real time)');
    s.msAvg = BLOCK_MS * SLOW_SHARE;
    expect(inspect(5600)).toBeUndefined();
    expect(s.slowSince).toBeNull();
    s.msAvg = 11;
    expect(inspect(12_000)).toBeUndefined();
    expect(s.slowSince).toBe(12_000);
    s.sinkOutstanding = 0;
    expect(inspect(20_000)).toBe('no audio for 20000 ms');
  });

  it('uses the rounded block age and exact watch age for health labels', () => {
    vi.spyOn(performance, 'now').mockReturnValue(2000);
    const s = processor();
    const check = (lastWatch: number) => moduleHealth('m', s, undefined, lastWatch, 1);
    expect(moduleHealth('m', undefined, undefined, 0, 0).state).toBe('missing');
    s.info.status = 'stopped';
    s.ready = false;
    expect(check(2000).state).toBe('stopped');
    s.info.status = 'loading';
    expect(check(2000).state).toBe('loading');
    s.ready = true;
    expect(check(1000).state).toBe('idle');
    expect(check(1000.001).state).toBe('not answering');
    s.blocks = 1;
    s.lastBlockAt = 1000.5;
    expect(check(2000)).toMatchObject({ state: 'not answering', answering: false, last_block_ms: 1000 });
    s.lastBlockAt = 1000.51;
    expect(check(0)).toMatchObject({ state: 'running', answering: true, last_block_ms: 999 });
    s.outstanding = 0;
    s.lastBlockAt = 0;
    expect(check(2000)).toMatchObject({ state: 'idle', answering: null });
  });

  it('resumes on valid replies but only measures nonnegative live render timings', () => {
    const { studio, s } = fixture();
    s.info.status = 'starved';
    studio['received'](s, 0, 8, 100);
    expect(s.info.status).toBe('streaming');
    expect(s).toMatchObject({ msAvg: 8, msPeak: 8, blocks: 1, lastReply: 100, outstanding: 0 });
    studio['received'](s, 512, 2, 101);
    expect(s.msAvg).toBeCloseTo(7.7);
    expect(s.msPeak).toBe(8 * 0.995);
    const { msAvg, msPeak } = s;
    studio['received'](s, 1024, -1, 102);
    studio['received'](s, 1536, NaN, 103);
    studio.exporting = true;
    s.info.status = 'starved';
    studio['received'](s, 2048, 90, 104);
    expect(s.info.status).toBe('streaming');
    expect(s).toMatchObject({ msAvg, msPeak, blocks: 5, lastReply: 104, outstanding: 0 });
  });
});

describe('watchdog clock, stage ownership and recovery', () => {
  it('forgives own stalls over 250 ms before suspending the watchdog during export', () => {
    const { studio, s } = fixture();
    const tick = (now: number) => studio['watchdog'](now);
    tick(1);
    tick(251);
    expect(s.lastReply).toBe(0);
    tick(501.01);
    expect(s.lastReply).toBeCloseTo(401.01);
    studio.exporting = true;
    s.lastReply = 999;
    tick(1000);
    expect(s.lastReply).toBe(999);
    tick(10_000);
    expect(s.lastReply).toBe(9900);
    expect(s.info.status).toBe('starved');
    expect(studio.healthLog).toHaveLength(0);
  });

  it('retains offline jobs and drops only live jobs ending strictly before the wide cutoff', () => {
    const { studio, s } = fixture();
    const end = 9_000_000_000;
    studio.audibleFrame = end + 48_000;
    s.outstanding = 0;
    const drop = vi.spyOn(studio['buses'], 'dropBefore');
    const fail = vi.spyOn(studio['sidechains'], 'failBefore');
    for (const t of [end - 1, end]) {
      studio['jobs'].set(t, job(t - 512));
      studio['busPlans'].set(t * RINGS, job(t));
    }
    studio.exporting = true;
    studio['watchdog'](100);
    expect(studio['jobs'].size).toBe(2);
    expect(studio['busPlans'].size).toBe(2);
    expect(drop).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
    studio.exporting = false;
    studio['watchdog'](110);
    expect([...studio['jobs'].keys()]).toEqual([end]);
    expect([...studio['busPlans'].keys()]).toEqual([end * RINGS]);
    expect(drop).toHaveBeenCalledWith(end);
    expect(fail).toHaveBeenCalledWith(studio.audibleFrame);
  });

  it('extends the watchdog while mounting, then retries once the cooldown expires', async () => {
    const { studio, s, id } = fixture();
    const reload = vi.spyOn(studio, 'reloadVerified').mockImplementation(async () => {
      s.info.status = 'streaming';
      s.outstanding = 0;
      return studio.healthOf(id);
    });
    studio['mounting'].set('other', Promise.resolve());
    studio['watchdog'](6000);
    expect(s.info.status).toBe('starved');
    studio['watchdog'](6000.5);
    expect(s.info.status).toBe('stopped');
    expect(s.info.error).toBe('no audio for 6001 ms');
    await vi.advanceTimersByTimeAsync(399);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(reload).toHaveBeenCalledWith(id);
    expect(studio.healthLog.map(e => e.what)).toEqual(['stopped', 'restarted']);
  });

  it('stops only a still-current live stage after worker confirmation', () => {
    const { studio, s, track, id } = fixture();
    const sent = vi.spyOn(studio.host, 'sendChain').mockReturnValue(true);
    const route = () => studio['routeChain'](s, track, job(0), []);
    expect(route()).toBe(true);
    expect(sent.mock.calls[0]![1].slowAfterMs).toBe(1500);
    studio['mounting'].set('other', Promise.resolve());
    expect(route()).toBe(true);
    expect(sent.mock.calls[1]![1].slowAfterMs).toBe(6000);
    const slow = sent.mock.calls[1]![4]!;
    studio.exporting = true;
    slow(0);
    studio.exporting = false;
    studio.audioRestarting = 'reset';
    slow(0);
    studio.audioRestarting = '';
    studio.devices.set(id, processor());
    slow(0);
    studio.devices.set(id, s);
    s.info.status = 'stopped';
    slow(0);
    expect(studio.healthLog).toHaveLength(0);
    s.info.status = 'streaming';
    slow(0);
    expect(studio.healthLog.at(-1)?.reason).toBe('no audio from active sink stage');
  });

  it('suppresses permanent failures and enforces a rolling minute restart budget', async () => {
    const { studio, s, id } = fixture();
    s.info.status = 'stopped';
    const reload = vi.spyOn(studio, 'reloadVerified').mockResolvedValue(studio.healthOf(id));
    const retry = (reason = 'fault') => studio['autoRecover'](s, reason);
    for (const why of ['bad hello', 'not allowed in this slot', 'no common encoding', 'unknown device']) retry('prefix ' + why);
    expect(vi.getTimerCount()).toBe(0);
    retry();
    retry();
    retry();
    expect(studio.healthLog.at(-1)).toMatchObject({ what: 'gave up', reason: 'stopped 3 times in a minute: fault' });
    await vi.advanceTimersByTimeAsync(400);
    expect(reload).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(59_600);
    retry();
    expect(studio.healthOf(id).restarts).toBe(1);
  });

  it.each(['export', 'replaced', 'streaming', 'removed'])('skips a retry after the module becomes %s', async mode => {
    const { studio, s, id } = fixture();
    s.info.status = 'stopped';
    const reload = vi.spyOn(studio, 'reloadVerified');
    studio['autoRecover'](s, 'fault');
    if (mode === 'export') studio.exporting = true;
    if (mode === 'replaced') studio.devices.set(id, processor());
    if (mode === 'streaming') s.info.status = 'streaming';
    if (mode === 'removed') studio.setProject(emptyProject());
    await vi.advanceTimersByTimeAsync(400);
    expect(reload).not.toHaveBeenCalled();
  });
});

it('confirms stale slow-stage notifications and expires host chains at the exact wall deadline', () => {
  const { studio } = fixture();
  const host = studio.host;
  const failed = vi.fn(), postMessage = vi.fn(), onSlow = vi.fn();
  const date = vi.spyOn(Date, 'now').mockReturnValue(1000);
  Object.assign(host, { worker: { postMessage }, workerFailed: failed });
  const stage = { channel: 'c', sink: 0, events: [] };
  const pending = { id: 7, stages: [stage], keys: ['c:0'], done: vi.fn(), onSlow, now: 1000 };
  host['rememberChain']({ ...pending, block: job(0) });
  const ping = { id: 7, stage: 0, t: 'stalled' as const };
  host['handleSlowMessage']({ ...ping, stage: -1, at: 1000 });
  host['handleSlowMessage']({ ...ping, stage: 1, at: 1000 });
  host['handleSlowMessage']({ ...ping, t: 'slow' });
  for (const at of ['750', NaN, 749]) host['handleSlowMessage']({ ...ping, at });
  expect(postMessage).toHaveBeenCalledTimes(4);
  expect(onSlow).not.toHaveBeenCalled();
  host['handleSlowMessage']({ ...ping, at: 750 });
  expect(onSlow).toHaveBeenCalledWith(0);
  host['prune'](249);
  expect(host['lastPrune']).toBe(0);
  host['prune'](250);
  expect(host['lastPrune']).toBe(250);
  date.mockReturnValue(4999);
  host['checkSinkExpiry']();
  expect(failed).not.toHaveBeenCalled();
  date.mockReturnValue(5000);
  host['checkSinkExpiry']();
  expect(failed).toHaveBeenCalledWith('sink worker unresponsive');
  host['finishChain'](7, { ms: [] });
  host['rememberChain']({ ...pending, block: { ...job(0), slowAfterMs: 6000 } });
  expect(host['chains'].get(7)?.expires).toBe(9000);
});
