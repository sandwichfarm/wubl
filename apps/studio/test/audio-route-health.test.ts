import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyProject, LiveFifo, MASTER_CHAIN, NO_LATENCY, RETURN_A, RINGS } from '@wubl/engine';
import type { ChainReply, DeviceHandle } from '@wubl/host';
import { ChannelResume } from '@wubl/host/recovery';
import { PROTOCOL_VERSION, type Hello } from '@wubl/protocol';
import { BLOCK } from '../src/audio/backend.ts';
import { moduleHealth, reportXruns, sameInfo, XRUN_WINDOW_MS } from '../src/audio/health.ts';
import type { ChainJob, Session } from '../src/audio/sessions.ts';
import { Studio } from '../src/audio/studio.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const hello: Hello = {
  protocol: PROTOCOL_VERSION, name: 'Keys', type: 'hello', role: 'instrument',
  params: [], pages: [], encodings: ['f32'],
};

function endpoint(track: number, ms: number, slot = 0): Session {
  const instanceId = `channel-${track}-${slot}`;
  const handle: DeviceHandle = {
    instanceId, frame: {} as HTMLIFrameElement, hash: '0'.repeat(64),
    onClosed: vi.fn(), onMessage: vi.fn(), close: vi.fn(), send: vi.fn(),
    onReconnecting: vi.fn(), onReconnected: vi.fn(),
  };
  return {
    handle, sent: new Set(), blocks: 1, encoding: 'f32', ready: true, slowSince: null,
    msPeak: ms, msAvg: ms, outstanding: 0, lastReply: 0, lastBlockAt: 0,
    info: { instanceId, track, slot, kind: slot ? 'filter' : 'keys', status: 'streaming', hello: slot ? null : hello },
  };
}

function snapshot(devices: Session[], ...bad: [number, number][]) {
  const byId = new Map(devices.map(s => [s.info.instanceId, s]));
  const now = 8000;
  vi.spyOn(performance, 'now').mockReturnValue(now);
  const recent = new Array<number>(RINGS).fill(0);
  for (const [ring, count] of bad) recent[ring] = count;
  return reportXruns([
    { at: now - XRUN_WINDOW_MS - 1, rings: [999] },
    { at: now - 979, rings: recent },
    { at: now - 10, rings: recent },
  ], byId, 1200, 60);
}

describe('XRUN attribution over an audio-clock window', () => {
  it('distinguishes a replaced hello from stable metadata and preserves millisecond precision', () => {
    const s = endpoint(2, 0.12345);
    s.msPeak = 1.56789;
    expect(sameInfo({ ...s.info }, s.info)).toBe(true);
    expect(sameInfo({ ...s.info, hello: { ...hello } }, s.info)).toBe(false);
    expect(sameInfo({ ...s.info, note: 'saved copy' }, s.info)).toBe(false);
    expect(moduleHealth(s.info.instanceId, s, undefined, 0, 0)).toMatchObject({
      title: 'Keys', ms_per_block: 0.123, ms_peak: 1.568, track: 2,
    });
  });

  it('keeps the session total separate from recent misses and aggregates costs for a single chain', () => {
    const stopped = endpoint(2, 35);
    stopped.info.status = 'stopped';
    const result = snapshot([stopped, endpoint(2, 1, 1), endpoint(2, 1.125, 2), endpoint(1, 0)], [2, 4]);
    expect(result).toMatchObject({
      total: 1200, pattern: 'one chain', per_second: 8, horizon_ms: 60, budget_ms: 10.67, modules_ms: 2.13,
      starving: [{ chain: 'track 3', per_second: 8 }],
      slowest: [
        { module: 'filter', where: 'track 3 chain 2', ms_per_block: 1.13, share: 0.11 },
        { module: 'filter', where: 'track 3 chain 1', ms_per_block: 1, share: 0.09 },
      ],
    });
    expect(result.reading).toContain('track 3 (2.1 ms)');
    expect(result.reading).toContain('Compare ms_per_block');
  });

  it('distinguishes an overloaded bus from a long dependency path without a slow module', () => {
    const bus = snapshot([endpoint(MASTER_CHAIN, 4, 1)], [RETURN_A + 1, 5], [MASTER_CHAIN, 7]);
    expect(bus.pattern).toBe('buses');
    expect(bus.starving).toEqual([
      { chain: 'the master chain', per_second: 14 }, { chain: 'return B', per_second: 10 },
    ]);
    expect(bus.reading).toContain('filter (master chain 1) alone takes 38%');
    expect(snapshot([], [RETURN_A, 1]).reading).toContain('busy view');
    const local = snapshot([endpoint(0, 0.5)], [0, 3], [3, 5]);
    expect(local.pattern).toBe('some chains');
    expect(local.reading).toContain('track 4, track 1');
    expect(local.reading).toContain('Longer paths');
  });

  it('counts unique active chains, limits the ranking, and never includes stopped sessions as suspects', () => {
    const devices = Array.from({ length: 10 }, (_, i) => endpoint(i, 0.5));
    const three: [number, number][] = [[0, 1], [1, 2], [2, 3]];
    expect(snapshot(devices, ...three).pattern).toBe('some chains');
    for (const d of devices.slice(3)) d.ready = false;
    const all = snapshot([...devices, endpoint(0, 1, 1)], ...three);
    expect(all.pattern).toBe('everything');
    expect(all.reading).toContain('busy view');
    expect(all.slowest).toHaveLength(5);
    const many = snapshot(devices, ...devices.map((_, i): [number, number] => [i, i + 1]));
    expect(many.starving).toHaveLength(8);
    expect(many.starving[0]).toEqual({ chain: 'track 10', per_second: 20 });
    expect(many.per_second).toBe(110);
  });

  it('clears stale diagnoses and keeps the full three-second boundary inclusive', () => {
    vi.spyOn(performance, 'now').mockReturnValue(5000);
    const log = [{ at: 2000, rings: [3] }];
    expect(reportXruns(log, new Map(), 4, 80).per_second).toBe(1);
    vi.mocked(performance.now).mockReturnValue(5001);
    expect(reportXruns(log, new Map(), 4, 80)).toMatchObject({
      total: 4, pattern: 'none', per_second: 0, starving: [], reading: 'no XRUNs in the last few seconds',
    });
  });
});

function studioFixture(sinkWorker = false) {
  vi.useFakeTimers();
  const send = vi.fn();
  vi.stubGlobal('window', Object.assign(new EventTarget(), { wublAudio: { send, sinkWorker } }));
  vi.stubGlobal('Worker', undefined);
  vi.stubGlobal('navigator', undefined);
  const project = emptyProject();
  const modules = [endpoint(0, 1), endpoint(1, 2), endpoint(2, 3)] as const;
  const tracks = modules.map(({ info }, i) => ({
    ...project.tracks[i]!, instrument: { id: info.instanceId, kind: info.kind, params: {} },
  }));
  const studio = new Studio({ ...project, tracks }, {} as HTMLElement);
  for (const session of modules) studio.devices.set(session.info.instanceId, session);
  function job(track: number, t0: number): ChainJob {
    return { track, t0, bpm: project.bpm, playing: true, frames: BLOCK,
      effects: [], fxEvents: [], stage: 0, lat: NO_LATENCY, direct: true };
  }
  return { studio, modules, send, tracks, job };
}

async function liveStudio() {
  const { studio, modules, send } = studioFixture();
  const recorded: Float32Array[] = [];
  let capture!: (data: Float32Array, peak: number) => void;
  vi.spyOn(studio['audio'], 'monitor').mockImplementation(() => {});
  vi.spyOn(studio['audio'], 'arm').mockImplementation(async receive => { capture = receive; });
  studio.liveTap = data => recorded.push(data);
  expect(await studio.enableLive()).toBe(true);
  for (const s of modules) {
    s.info.hello = { ...hello, sidechain: true };
    studio['inputs'][s.info.track] = { kind: 'live' };
  }
  return { studio, modules, send, capture, recorded };
}

describe('insert routing and export diagnostics', () => {
  it('ignores a bypassed insert but reports a missing insert when exporting the original chain', () => {
    const { studio, job } = studioFixture();
    const missing = { id: 'echo', kind: 'fx-delay', params: {} };
    const bypassed = { id: 'eq', kind: 'fx-eq', params: {}, bypass: true };
    const render = { ...job(0, 0), effects: [bypassed, missing] };
    expect(studio['nextStage'](render)).toBeUndefined();
    expect(studio['renderSkipped'].size).toBe(0);
    studio.exporting = true;
    expect(studio['nextStage'](render)).toBeUndefined();
    expect([...studio['renderSkipped'].values()]).toEqual([
      { id: 'echo', kind: 'fx-delay', track: 0, slot: 2, why: 'not loaded' },
    ]);
  });

  it('distinguishes a live track still mounting from one omitted during export', () => {
    const { studio, modules: [a] } = studioFixture();
    a.ready = false;
    expect(studio['collectSources']().delivering).toEqual([1, 2]);
    expect(studio['renderSkipped'].size).toBe(0);
    studio.exporting = true;
    expect(studio['collectSources']().delivering).toEqual([1, 2]);
    expect(studio['renderSkipped'].get(a.info.instanceId)?.why).toBe('not ready');
  });

  it('keeps the original dry stereo PCM until a shaped insert can be blended', () => {
    const { studio, job } = studioFixture();
    const stage = endpoint(0, 1, 1);
    const ref = { id: stage.info.instanceId, kind: stage.info.kind, params: {} };
    const dry = new Float32Array(BLOCK * 2);
    dry.set([1, -0.5]);
    const mid: ChainJob = { ...job(0, 0), effects: [{ ...ref, ms: 'mid' }] };
    studio['sendStage'](stage, mid, dry);
    expect(mid.slot?.dry).toBe(dry);
    expect(mid.slot?.ms).toBe('mid');
    const wet = new Float32Array(BLOCK * 2);
    wet.set([0.25, 0.25]);
    expect(stage.handle.send).toHaveBeenCalledWith(expect.objectContaining({ input: wet }), true);
    const parallel: ChainJob = { ...job(0, BLOCK), effects: [{ ...ref, mix: 0.25 }] };
    studio['sendStage'](stage, parallel, dry);
    expect(parallel.slot).toEqual({ dry, mix: 0.25 });
    expect(stage.handle.send).toHaveBeenLastCalledWith(expect.objectContaining({ input: dry }), false);
  });

  it('limits stalled export diagnostics to outstanding jobs on selected tracks', () => {
    const { studio, modules: [a, b, c] } = studioFixture();
    expect(studio['slowestSession']()).toBeNull();
    a.lastReply = 20;
    b.lastReply = 10;
    c.lastReply = 15;
    a.outstanding = b.outstanding = c.outstanding = 1;
    expect(studio['slowestSession']()).toBe(b);
    studio['renderOnly'] = new Set([0, 2]);
    expect(studio['slowestSession']()).toBe(c);
    c.outstanding = 0;
    expect(studio['slowestSession']()).toBe(a);
  });
});

describe('direct mixer lease lifecycle', () => {
  it('requires the current lease ACK, then credits direct delivery without a second PCM path', () => {
    const { studio, send, modules: [a, b], tracks, job } = studioFixture();
    const tokens: (number | undefined)[] = [];
    const replies: ((reply: ChainReply) => void)[] = [];
    vi.spyOn(studio.host, 'sendChain').mockImplementation((_stages, block, done, open) => {
      expect(block.direct).toBe(true);
      tokens.push(open?.());
      replies.push(done);
      return true;
    });
    const dispatch = (at: number) => studio['routeChain'](a, tracks[0]!, job(0, at), []);
    expect(dispatch(0)).toBe(true);
    expect(send).toHaveBeenCalledWith({ t: 'pcmOpen', track: 0, token: 1, t0: 0 });
    studio['onRouteEvent']({ t: 'pcmReady', track: 0, token: 3 });
    dispatch(BLOCK);
    studio['onRouteEvent']({ t: 'pcmReady', track: 0, token: 1 });
    const at = 2 * BLOCK;
    studio['governor'].begin(at, performance.now(), 1);
    dispatch(at);
    expect(tokens).toEqual([undefined, undefined, 1]);
    const pcm = new Float32Array(2 * BLOCK);
    replies[0]!({ ms: [1], pcm });
    replies[1]!({ ms: [null], pcm });
    expect(send.mock.calls.filter(([m]) => m.t === 'blk')).toHaveLength(2);
    replies[2]!({ ms: [1.5] });
    expect(studio['governor'].inFlightSince(at)).toBe(0);
    expect(studio.routingDiagnostics).toMatchObject({ sinkBlocks: 3, directBlocks: 1, lostBlocks: 0 });
    expect(a.outstanding).toBe(0);
    send.mockClear();
    studio['releaseRoute'](b);
    expect(send).not.toHaveBeenCalled();
    studio['releaseRoute'](a);
    // The local close operation must remain idempotent after release.
    studio['closeMixerRoute'](0);
    expect(send).toHaveBeenCalledExactlyOnceWith({ t: 'pcmClose', track: 0, token: 1 });
  });

  it('closes a failed direct route once and ignores errors from the previous audio engine', () => {
    const { studio, send, modules: [a], tracks, job } = studioFixture();
    const replies: ((reply: ChainReply) => void)[] = [];
    vi.spyOn(studio.host, 'sendChain').mockImplementation((_stages, _block, done, open) => {
      expect(open?.()).toBe(17);
      replies.push(done);
      return true;
    });
    studio['directOwners'].set(0, { token: 17, stages: [a], ready: true });
    studio['routeChain'](a, tracks[0]!, job(0, 0), []);
    studio['routeChain'](a, tracks[0]!, job(0, BLOCK), []);
    replies[0]!({ ms: [], error: 'channel disconnected' });
    expect(send).toHaveBeenCalledExactlyOnceWith({ t: 'pcmClose', track: 0, token: 17 });
    studio.audioRestarting = 'reopening output';
    replies[1]!({ ms: [], error: 'channel disconnected' });
    expect(studio.routingDiagnostics).toMatchObject({ sinkErrors: 1, lostBlocks: 1 });
    expect(a.outstanding).toBe(0);
    expect(a.sinkOutstanding).toBe(0);
  });

  it('drains a previous owner at the replacement block and closes both tokens when cancelled', () => {
    const { studio, send, modules: [a], tracks, job } = studioFixture();
    const old = endpoint(0, 1);
    studio['directOwners'].set(0, { token: 19, stages: [old], ready: true });
    vi.spyOn(studio.host, 'sendChain').mockImplementation((_stages, _block, _done, open) => {
      expect(open?.()).toBeUndefined();
      return true;
    });
    studio['routeChain'](a, tracks[0]!, job(0, BLOCK), []);
    studio['cancelRoutes']();
    expect(send.mock.calls.map(([message]) => message)).toEqual([
      { t: 'pcmClose', track: 0, token: 19, until: BLOCK },
      { t: 'pcmOpen', track: 0, token: 1, t0: BLOCK },
      { t: 'pcmClose', track: 0, token: 19 },
      { t: 'pcmClose', track: 0, token: 1 },
    ]);
  });
});

describe('worker fallback and sidechain delivery', () => {
  it('keeps cancellation safe when the desktop has requested a sink worker but it cannot start', () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { studio } = studioFixture(true);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('sink worker unavailable'), expect.anything());
    const cancelled = vi.spyOn(studio.host, 'cancelChains');
    studio['cancelRoutes']();
    expect(cancelled).toHaveBeenCalledExactlyOnceWith();
  });

  it('keeps a recording Torus instrument on the shell path', () => {
    const { studio, modules: [a], tracks, job } = studioFixture();
    a.info = { ...a.info, kind: 'torus' };
    studio.scheduler.recording = true;
    const submit = vi.spyOn(studio.host, 'sendChain');
    const track = { ...tracks[0]!, instrument: { ...tracks[0]!.instrument, kind: 'torus' } };
    expect(studio['routeChain'](a, track, job(0, 0), [])).toBe(false);
    expect(submit).not.toHaveBeenCalled();
  });

  it('does not retire an already stopped chain again on late cancellation', () => {
    const { studio, modules: [a], tracks, job } = studioFixture();
    let reply!: (result: ChainReply) => void;
    vi.spyOn(studio.host, 'sendChain').mockImplementation((_stages, _block, done) => {
      reply = done;
      return true;
    });
    studio['routeChain'](a, tracks[0]!, job(0, 0), []);
    a.info.status = 'stopped';
    reply({ ms: [], error: 'cancelled' });
    expect(studio.routingDiagnostics).toMatchObject({ cancelledChains: 0, sinkErrors: 0, lostBlocks: 0 });
    expect(a.outstanding).toBe(0);
  });

  it('falls back to the shell when a worker refuses a chain or its effect is unavailable', () => {
    const { studio, modules: [a], tracks, job } = studioFixture();
    const submit = vi.spyOn(studio.host, 'sendChain').mockReturnValue(false);
    expect(studio['routeChain'](a, tracks[0]!, job(0, 0), [])).toBe(false);
    const track = { ...tracks[0]!, effects: [{ id: 'missing', kind: 'filter', params: {} }] };
    expect(studio['routeChain'](a, track, job(0, BLOCK), [])).toBe(false);
    expect(submit).toHaveBeenCalledOnce();
    expect(a.outstanding).toBe(0);
  });

  it('sends an unmodulated render for a disabled source or a cancelled dependency', () => {
    const { studio, send, modules, tracks, job } = studioFixture();
    const target = modules[1];
    target.info.hello = { ...hello, sidechain: true };
    studio['inputs'][1] = { kind: 'track', track: 0 };
    studio['directOwners'].set(1, { token: 9, stages: [target], ready: true });
    studio['requestInstrument'](target, tracks[1]!, job(1, BLOCK), [], [undefined, target]);
    expect(send).toHaveBeenCalledWith({ t: 'pcmClose', track: 1, token: 9, until: BLOCK });
    const waiting = job(1, 2 * BLOCK);
    studio['requestInstrument'](target, tracks[1]!, waiting, [], modules);
    expect(waiting.waitingForSource).toBe(true);
    expect(target.handle.send).toHaveBeenCalledOnce();
    studio['sidechains'].deliver(0, 2 * BLOCK, null);
    expect(waiting.waitingForSource).toBe(false);
    expect(target.handle.send).toHaveBeenCalledTimes(2);
    for (const [payload] of vi.mocked(target.handle.send).mock.calls) {
      expect(payload).not.toHaveProperty('sidechain');
    }
  });

  it('revokes only related draining owners and never recloses an expired lease', () => {
    const { studio, send, modules: [a, b, c] } = studioFixture();
    for (const s of [a, b, c]) {
      const track = s.info.track;
      studio['directOwners'].set(track, { token: track + 1, ready: true, stages: [s] });
      studio['drainMixerRoute'](track, (track + 1) * BLOCK);
    }
    expect(send).toHaveBeenCalledTimes(3);
    send.mockClear();
    studio['advanceRoutes'](BLOCK);
    studio['releaseRoute'](b);
    expect(send.mock.calls).toEqual([[{ t: 'pcmClose', track: 1, token: 2 }]]);
    studio['cancelRoutes']();
    expect(send.mock.calls[1]).toEqual([{ t: 'pcmClose', track: 2, token: 3 }]);
    expect(send).toHaveBeenCalledTimes(2);
    studio['cancelRoutes']();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('advances live capture over a real scheduler jump and preserves both the recording and the miss', async () => {
    const { studio, modules, send, capture, recorded } = await liveStudio();
    const chunks = Array.from({ length: 9 }, (_, i) => new Float32Array(BLOCK * 2).fill(i / 10));
    for (const chunk of chunks) capture(chunk, 1);
    studio.scheduler.play(0);
    studio['pump'](0, BLOCK);
    studio['pump'](2 * BLOCK, 6 * BLOCK, 5 * BLOCK);
    expect(studio.skippedBlocks).toBe(4);
    expect(send).toHaveBeenCalledWith({ t: 'quiet', until: 6 * BLOCK });
    for (const s of modules) {
      const sent = vi.mocked(s.handle.send).mock.calls.at(-1)?.[0];
      expect(sent).toMatchObject({ type: 'render', t0: 5 * BLOCK, sidechain: chunks[5] });
    }
    expect(studio.liveStats()).toEqual({
      frames: 3 * BLOCK, underflows: 0, overflows: 0, resyncs: 1, discardedFrames: 4 * BLOCK,
    });
    expect(recorded).toEqual(chunks);
    recorded.forEach((v, i) => expect(v).toBe(chunks[i]));
  });

  it('waits for delayed capture after a coalesced clock and resumes on the current interval', async () => {
    const { studio, modules, send, capture, recorded } = await liveStudio();
    const chunks = Array.from({ length: 13 }, (_, i) => new Float32Array(BLOCK * 2).fill((i + 1) / 16));
    for (const chunk of chunks.slice(0, 4)) capture(chunk, 1);
    // Eight native clock intervals elapse while five blocks are queued at a locked 40 ms lead.
    const clock = (frame: number) => studio['onAudio']({
      t: 'clock', frame, horizon: 40, target: frame + 5 * BLOCK, restart: frame + 3 * BLOCK,
    });
    studio.horizonLock = 40;
    studio.scheduler.play(0);
    studio.scheduler.frontier = 4 * BLOCK;
    clock(0);
    for (const s of modules) {
      expect(vi.mocked(s.handle.send).mock.calls[0]?.[0]).toMatchObject({ t0: 4 * BLOCK, sidechain: chunks[0] });
    }
    clock(8 * BLOCK);
    expect(studio.skippedBlocks).toBe(6);
    expect(send).toHaveBeenCalledWith({ t: 'quiet', until: 12 * BLOCK });
    for (const s of modules) {
      const requests = vi.mocked(s.handle.send).mock.calls.map(([m]) => m);
      expect(requests).toMatchObject([4, 11, 12].map(i => ({ type: 'render', t0: i * BLOCK })));
      for (const request of requests.slice(1)) expect(request).not.toHaveProperty('sidechain');
    }
    for (const chunk of chunks.slice(4)) capture(chunk, 1);
    clock(9 * BLOCK);
    for (const s of modules) {
      expect(vi.mocked(s.handle.send).mock.calls.at(-1)?.[0]).toMatchObject({ t0: 13 * BLOCK, sidechain: chunks[9] });
    }
    expect(studio.liveStats()).toEqual({
      frames: 3 * BLOCK, underflows: 1, overflows: 0, resyncs: 1, discardedFrames: 8 * BLOCK,
    });
    expect(recorded).toEqual(chunks);
  });

  it('snapshots one live block per frame, shares it with both readers and leaves it out of export', () => {
    const { studio, modules, tracks, job } = studioFixture();
    const fifo = studio['liveFifo'] = new LiveFifo(BLOCK);
    const captured: unknown[] = [];
    for (const s of modules) {
      s.info.hello = { ...hello, sidechain: true };
      studio['inputs'][s.info.track] = { kind: 'live' };
      vi.mocked(s.handle.send).mockImplementation(m => captured.push(structuredClone(m)));
    }
    const request = (track: number, t0: number) =>
      studio['requestInstrument'](modules[track]!, tracks[track]!, job(track, t0), [], modules);
    const first = new Float32Array(2 * BLOCK).fill(0.125);
    fifo.push(first);
    fifo.push(new Float32Array(2 * BLOCK).fill(-0.25));
    request(0, 0);
    request(1, 0);
    expect(fifo.frames).toBe(BLOCK);
    studio.exporting = true;
    request(2, BLOCK);
    expect(captured[2]).toMatchObject({ type: 'render', offline: true });
    expect(captured[2]).not.toHaveProperty('sidechain');
    expect(fifo.frames).toBe(BLOCK);
    studio.exporting = false;
    request(2, BLOCK);
    expect(captured[0]).toMatchObject({ sidechain: first });
    expect(captured[1]).toMatchObject({ sidechain: first });
    expect(captured[3]).toMatchObject({ sidechain: new Float32Array(2 * BLOCK).fill(-0.25) });
    request(1, 2 * BLOCK);
    expect(captured[4]).not.toHaveProperty('sidechain');
  });
});

describe('replacement channel failure isolation', () => {
  function recovery() {
    vi.useFakeTimers();
    const session = endpoint(0, 1);
    const original = session.handle;
    const failed = vi.fn();
    const resume = new ChannelResume(session, () => true, vi.fn(), failed);
    const lost = vi.mocked(original.onReconnecting!).mock.calls[0]![0];
    const open = vi.mocked(original.onReconnected!).mock.calls[0]![0];
    return { original, failed, session, resume, open, lose: () => lost('transport ended', [0]) };
  }

  it.each(['not ready', 'no hello', 'duplicate loss'])('abandons unavailable processors during %s', reason => {
    const { session, failed, original, lose } = recovery();
    if (reason === 'not ready') session.ready = false;
    if (reason === 'no hello') session.info.hello = null;
    if (reason === 'duplicate loss') lose();
    lose();
    expect(failed).toHaveBeenCalledWith('processor unavailable during sink recovery');
    expect(session.handle).toBe(original);
    expect(original.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('discards the entire queue when a message cannot be cloned', () => {
    const { session, failed, original, lose, open, resume } = recovery();
    lose();
    const stale = session.handle;
    stale.send({ type: 'render', t0: 0 });
    stale.send({ type: 'render', t0: BLOCK, invalid: () => 0 });
    stale.send({ type: 'render', t0: 2 * BLOCK });
    open();
    expect(resume.consume(hello)).toBe(false);
    expect(failed).toHaveBeenCalledWith('invalid queued device message');
    expect(original.send).not.toHaveBeenCalled();
  });

  it('does not credit a replay when the replacement rejects a queued send', () => {
    const { session, failed, original, lose, open, resume } = recovery();
    vi.mocked(original.send).mockImplementation(() => { throw Error('closed'); });
    lose();
    session.handle.send({ type: 'render', t0: 0 });
    open();
    expect(resume.consume(hello)).toBe(true);
    expect(failed).toHaveBeenCalledWith('replacement sink rejected queued work');
    expect(resume.resumed).toBe(0);
    expect(original.close).toHaveBeenCalledOnce();
  });
});
