import { describe, expect, it, vi } from 'vitest';
import { AdaptiveQualityPolicy, Calibration, LiveQuality, LoadGovernor, readReference } from '../src/audio/load.ts';
import { QUALITY_PARAM } from '../../../packages/device/src/acoustic/quality.ts';

const standard = { horizon: 40, locked: false, xruns: 0, buffer: 0 };

function blocks(load: LoadGovernor, start: number, reply: number, n = 64) {
  for (let i = 0; i < n; i++) {
    const now = start + i * 512 / 48;
    const frame = i * 512;
    load.clock(frame, now);
    load.begin(frame + 2048, now, 2);
    load.delivered(frame + 2048, now + 1);
    load.delivered(frame + 2048, now + reply);
    load.delivered(frame + 2048, now + 100); // duplicate
  }
}

describe('live performance governor', () => {
  it('uses the last mixer submission and includes clock lag in the deadline', () => {
    const g = new LoadGovernor(48000, 512, 8);
    blocks(g, 100, 31);
    expect(g.update(910, standard, [])).toBeNull();
    expect(g.report.replyP99).toBeCloseTo(31);
    expect(g.report.marginP5).toBeCloseTo(2048 / 48 - 31);
    expect(g.update(1200, standard, [])).toBe(50);
    expect(g.update(1500, standard, [])).toBeNull();
    expect(g.report.xruns).toBe(0);
    expect(g.report.fps).toBe(15);
  });

  it('adds at most one block when the old horizon is exactly aligned', () => {
    const g = new LoadGovernor(48000, 512, 8);
    const observation = { ...standard, horizon: 128 };
    blocks(g, 100, 31);
    expect(g.update(910, observation, [])).toBeNull();
    const boosted = g.update(1200, observation, []);
    expect(boosted).toBe(138);
    const target = (ms: number) => Math.ceil((ms * 48 + 512) / 512) * 512;
    expect(target(boosted!) - target(observation.horizon)).toBe(512);
  });

  it('respects manual horizons, stays bounded and waits to restore visual rates', () => {
    const g = new LoadGovernor(48000, 512, 8);
    blocks(g, 1, 39);
    expect(g.update(750, { ...standard, locked: true }, [])).toBeNull();
    expect(g.update(1050, { ...standard, locked: true }, [])).toBeNull();
    expect(g.report.locked).toBe(true);
    blocks(g, 1100, 144);
    g.update(1900, { ...standard, horizon: 145 }, []);
    expect(g.update(2200, { ...standard, horizon: 145 }, [])).toBe(150);
    g.reset();
    blocks(g, 2300, 2);
    g.update(3100, standard, []);
    expect(g.report.fps).toBe(15);
    g.update(4600, standard, []);
    expect(g.report.fps).toBe(30);
    g.update(6800, standard, []);
    expect(g.report.fps).toBe(60);
  });

  it('uses the output device rate and accounts for overruns between delivered meter samples', () => {
    const g = new LoadGovernor(48000, 512, 8);
    const native = { ...standard, buffer: 96, callbackRate: 96000, overBudgetCallbacks: 0 };
    g.due(500, 300, 0.3);
    g.update(500, native, []);
    expect(g.report).toMatchObject({ callbackBudgetMs: 1, overBudgetCallbacks: 0, load: 0.3 });
    g.update(800, { ...native, overBudgetCallbacks: 3 }, []);
    expect(g.report).toMatchObject({ load: 1, fps: 15, xruns: 0, overBudgetCallbacks: 3 });
    g.update(1100, { ...native, overBudgetCallbacks: 3 }, []);
    expect(g.report.load).toBeCloseTo(0.3);
    g.reset();
    expect(g.report.overBudgetCallbacks).toBeUndefined();
  });

  it('keeps normalized callback pressure separate from the latest buffer and raw durations', () => {
    const g = new LoadGovernor(48000, 512, 8);
    const native = { ...standard, buffer: 128, callbackRate: 48000, overBudgetCallbacks: 0 };
    g.due(100, 3000); // An older helper reported only the interval maximum.
    g.update(100, native, []);
    expect(g.report).toMatchObject({ callbackMs: 3, load: 0, fps: 60 });
    g.due(300, 3000, 0.5625); // This maximum came from a 256-frame callback.
    g.update(400, native, []);
    expect(g.report).toMatchObject({ callbackMs: 3, callbackBudgetShare: 0.5625, load: 0.5625, fps: 60 });
    g.reset();
    g.due(800, 5000);
    g.update(800, native, []);
    expect(g.report).toMatchObject({ callbackMs: 5, load: 0, fps: 60 });
    expect(g.report.callbackBudgetShare).toBeUndefined();
  });

  it('does not reinterpret a cumulative native counter as new misses after gaps or reset', () => {
    const g = new LoadGovernor(48000, 512, 8);
    const native = { ...standard, buffer: 128, callbackRate: 48000, overBudgetCallbacks: 9 };
    g.update(100, native, []);
    expect(g.report.load).toBe(1); // misses before the first meter are still real
    g.update(350, { ...native, overBudgetCallbacks: undefined }, []);
    g.update(600, native, []);
    expect(g.report.load).toBe(0);
    g.update(850, { ...native, overBudgetCallbacks: 10 }, []);
    expect(g.report.load).toBe(1);
    g.reset();
    g.update(1100, { ...native, overBudgetCallbacks: 10 }, []);
    expect(g.report.load).toBe(0);
  });

  it('ranks chains by DSP, projects per kind and includes native callback pressure', () => {
    const g = new LoadGovernor(48000, 512, 8);
    const modules = [{ track: 0, kind: 'poly', ms: 0.1, reduced: false },
      { track: 1, kind: 'poly', ms: 0.1, reduced: false },
      { track: 1, kind: 'fx-saturate', ms: 0.25, reduced: false }];
    expect(g.projectedLoadBasis('fx-saturate')).toBeNull();
    g.calibration.state = 'ready';
    g.update(100, standard, modules);
    expect(g.report.tracks[0]).toEqual({ track: 1, ms: 0.35 });
    expect(g.projectedLoad('fx-saturate')).toBeGreaterThan(g.projectedLoad());
    expect(g.projectedLoadBasis('fx-saturate')).toBe('measured-kind');
    expect(g.projectedLoadBasis('op1-vocoder')).toBe('poly-reference');
    const budget = g.report.headroom;
    expect(g.due(500, 3000, 1.125)).toBe(true);
    g.update(500, { ...standard, buffer: 128 }, modules);
    expect(g.report.callbackMs).toBe(3);
    expect(g.report.headroom).toBeLessThan(budget);
    expect(g.report.fps).toBe(15);
    g.update(2000, { ...standard, buffer: 128 }, modules);
    expect(g.reduceQuality).toBe(false);
    g.adaptiveQuality = true;
    expect(g.reduceQuality).toBe(true);
    g.adaptiveQuality = false;
    expect(g.restoreQuality).toBe(true);
  });

  it('shows uncapped finite module cost in the musician-facing track breakdown', () => {
    const g = new LoadGovernor(48000, 512, 8);
    g.update(100, standard, [
      { track: 0, kind: 'poly', ms: 50, reduced: false },
      { track: 1, kind: 'poly', ms: NaN, reduced: false },
      { track: 2, kind: 'poly', ms: -5, reduced: false },
    ]);
    expect(g.report.tracks[0]).toEqual({ track: 0, ms: 50 });
    expect(g.report.tracks.every(track => Number.isFinite(track.ms) && track.ms >= 0)).toBe(true);
  });

  it('uses the poly reference when a kind has only adaptively reduced timings', () => {
    const reduced = new LoadGovernor(48000, 512, 8);
    const fullTier = new LoadGovernor(48000, 512, 8);
    const empty = new LoadGovernor(48000, 512, 8);
    reduced.calibration.state = fullTier.calibration.state = 'ready';
    reduced.update(100, standard, [{ track: 0, kind: 'fx-saturate', ms: 0.02, reduced: true }]);
    fullTier.update(100, standard, [{ track: 0, kind: 'fx-saturate', ms: 0.2, reduced: false }]);
    empty.update(100, standard, []);

    expect(reduced.report.load).toBeGreaterThan(empty.report.load);
    expect(reduced.report.load).toBeLessThan(fullTier.report.load);
    expect(reduced.projectedLoadBasis('fx-saturate')).toBe('poly-reference');
    expect(reduced.projectedLoad('fx-saturate')).toBeCloseTo(reduced.projectedLoad(), 10);
    expect(fullTier.projectedLoadBasis('fx-saturate')).toBe('measured-kind');
  });

  it('uses the poly reference when a kind is manually below its default tier', () => {
    const g = new LoadGovernor(48000, 512, 8);
    g.calibration.state = 'ready';
    g.update(100, standard, [{ track: 0, kind: 'poly', ms: 0.02, reduced: false, defaultTier: false }]);
    expect(g.report.load).toBeGreaterThan(0);
    expect(g.projectedLoadBasis('poly')).toBe('poly-reference');
    expect(g.projectedLoad('poly')).toBeCloseTo(g.projectedLoad('op1-vocoder'), 10);
  });
});

describe('governor clock and delivery recovery', () => {
  it('protects routed live input while continuing to expose delivery pressure', () => {
    const g = new LoadGovernor(48000, 512, 8);
    const liveSidechain = { frames: 1536, underflows: 1, overflows: 2 };
    blocks(g, 100, 31);
    expect(g.update(910, standard, [])).toBeNull();
    expect(g.update(1200, { ...standard, liveSidechain:'pending' }, [])).toBeNull();
    expect(g.update(1500, { ...standard, liveSidechain }, [])).toBeNull();
    expect(g.update(1800, { ...standard, liveSidechain }, [])).toBeNull();
    expect(g.report).toMatchObject({ fps: 15, liveSidechain, locked:false });
    expect(g.report.replyP99).toBeCloseTo(31);
    // Removing the input requires fresh sustained pressure, with no cooldown
    // left behind by the increases that never took place.
    expect(g.update(2050, standard, [])).toBeNull();
    expect(g.update(2300, standard, [])).toBe(50);
    expect(g.report.liveSidechain).toBeUndefined();
    g.reset();
    expect(g.report.liveSidechain).toBeUndefined();
  });

  it.each([true, false])('omits the partial sample and wakes pacing once (cancel first %s)', first => {
    const g = new LoadGovernor(48000, 512, 8);
    g.afterDelivery = vi.fn();
    g.begin(512, 0, 2);
    if (first) g.retireChain(512, 10);
    else g.delivered(512, 10);
    expect(g.inFlightSince(0)).toBe(1);
    expect(g.afterDelivery).not.toHaveBeenCalled();
    if (first) g.delivered(512, 20);
    else g.retireChain(512, 20);
    g.retireChain(512, 25);
    expect(g.afterDelivery).toHaveBeenCalledOnce();
    expect(g.retiredMeasurements).toBe(1);
    g.update(2000, standard, []);
    expect(g.report).toMatchObject({stalled:false,replyP99:0,marginP5:0});
  });

  it('keeps pressure from a second ring that never arrived after an edit', () => {
    const g = new LoadGovernor(48000, 512, 8);
    g.begin(512, 10, 2);
    g.retireChain(512, 20);
    g.update(1510, { ...standard, xruns:3 }, []);
    expect(g.report).toMatchObject({stalled:true,xruns:3});
    expect(g.retiredMeasurements).toBe(0);
  });

  it('discards only unresolved measurements when a stopped graph is replaced', () => {
    const g = new LoadGovernor(48000, 512, 8);
    g.clock(0, 0);
    g.begin(512, 0, 1);
    g.delivered(512, 3);
    g.begin(1024, 10, 2);
    g.delivered(1024, 12);
    g.retireGraph(15);
    expect(g.retiredMeasurements).toBe(1);
    g.delivered(1024, 112);
    g.update(200, standard, []);
    expect(g.report).toMatchObject({ replyP99: 3, stalled: false });
    g.update(2000, standard, []);
    expect(g.report.stalled).toBe(false);
  });

  it('preserves actual stalls and XRUNs when retiring newer measurements', () => {
    const g = new LoadGovernor(48000, 512, 8);
    g.begin(512, 100, 1);
    g.begin(1024, 1599, 1);
    g.retireGraph(1600);
    g.update(1601, { ...standard, xruns: 7 }, []);
    expect(g.retiredMeasurements).toBe(1);
    expect(g.report).toMatchObject({ xruns: 7, stalled: true, fps: 15 });
  });

  it('keeps lost delivery pressure until a complete block or reset proves recovery', () => {
    const g = new LoadGovernor(48000, 512, 8);
    g.adaptiveQuality = true;
    g.begin(123, 10, 2);
    g.delivered(123, 12);
    g.update(1700, standard, []);
    expect(g.report).toMatchObject({ stalled: true, load: 1, fps: 15 });
    g.update(4000, standard, []);
    expect(g.report.stalled).toBe(true);
    expect(g.restoreQuality).toBe(false);
    g.begin(400, 4100, 1);
    g.delivered(400, 4101);
    g.update(4102, standard, []);
    expect(g.report.stalled).toBe(false);
    expect(g.report.load).toBeLessThan(1);
    g.begin(500, 4200, 1);
    g.update(5800, standard, []);
    expect(g.report.stalled).toBe(true);
    g.reset();
    expect(g.report.stalled).toBe(false);
  });

  it('normalizes main-thread work by the full coalesced clock advance', () => {
    const g = new LoadGovernor(48000, 512, 8);
    g.mainThreadBusy(8, 1024, 100);
    g.update(110, standard, []);
    expect(g.report.mainThread).toBeCloseTo(0.375);
    expect(g.report.renderer).toBeCloseTo(0.375);
    g.mainThreadBusy(30, 0, 200);
    g.mainThreadBusy(NaN, 512, 200);
    g.update(210, standard, []);
    expect(g.report.mainThread).toBeCloseTo(0.375);
    g.update(1700, standard, []);
    expect(g.report.mainThread).toBeUndefined();
    g.mainThreadBusy(12, 512, 1800);
    g.update(1810, standard, []);
    expect(g.report.load).toBeGreaterThan(1);
    expect(g.report.fps).toBe(15);
  });

  it('drops stale telemetry when the clock stops and cancels pending deadline warnings', () => {
    const g = new LoadGovernor(48000, 512, 8);
    blocks(g, 100, 39);
    g.update(840, standard, [{ track: 0, kind: 'poly', ms: 1.5, reduced: false }]);
    expect(g.snapshot(1000, true)).toMatchObject({ active: true, fps: 15 });
    expect(g.snapshot(2400, true)).toMatchObject({ active: false, tracks: [], fps: 60, replyP99: 0 });
    g.update(2500, standard, []);
    expect(g.snapshot(2510, false).active).toBe(false);
  });

});

describe('machine calibration', () => {
  it('rejects stale, foreign and malformed calibration data', () => {
    const measurement = { poly: 0.21, transport: 0.04 };
    const saved = JSON.stringify({ at: 100, fingerprint: 'v1', measurement });
    expect(readReference(saved, 'v1', 105)).toEqual(measurement);
    expect(readReference(saved, 'v2', 105)).toBeNull();
    expect(readReference(saved, 'v1', 99)).toBeNull();
    expect(readReference(saved, 'v1', 31 * 86400_000)).toBeNull();
    for (const bad of [null, '{}', 'x', saved.replace('0.21', '-5')]) expect(readReference(bad, 'v1', 105)).toBeNull();
  });

  it('keeps the previous saved measurement when forced calibration cannot start', () => {
    const saved = JSON.stringify({ fingerprint: 'old', at: 1, measurement: { poly: 0.2, transport: 0.03 } });
    const storage = {
      getItem: () => saved,
      setItem: () => { throw new Error('must not write'); },
      removeItem: () => { throw new Error('must not delete'); },
      clear: () => undefined,
      key: () => null,
      get length() { return 1; },
    };
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('Worker', undefined);
    try {
      const calibration = new Calibration();
      const states: string[] = [];
      calibration.run(48000, 512, true, (state) => states.push(state));
      expect(calibration.state).toBe('unavailable');
      expect(states).toEqual(['unavailable']);
      expect(storage.getItem()).toBe(saved);
    } finally { vi.unstubAllGlobals(); }
  });

  it('notifies report owners when a stopped recalibration finishes', () => {
    class WorkerMock {
      onerror: ((event: ErrorEvent) => void) | null = null;
      onmessageerror: ((event: MessageEvent) => void) | null = null;
      onmessage: ((event: MessageEvent) => void) | null = null;
      postMessage() { this.onmessage?.({ data: { poly: 0.2, transport: 0.03 } } as MessageEvent); }
      terminate() {}
    }
    let stored: string | null = null;
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: (_key: string, value: string) => { stored = value; },
      removeItem: () => undefined,
      clear: () => undefined,
      key: () => null,
      get length() { return stored === null ? 0 : 1; },
    });
    vi.stubGlobal('Worker', WorkerMock);
    try {
      const calibration = new Calibration();
      const states: string[] = [];
      calibration.run(48000, 512, true, (state) => states.push(state));
      expect(calibration.state).toBe('ready');
      expect(states).toEqual(['ready']);
      expect(stored).toContain('"poly":0.2');
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('temporary acoustic detail', () => {
  it('attributes DSP costs to the tier of the rendered block even when replies arrive after restoration', () => {
    const q = LiveQuality.from([QUALITY_PARAM])!;
    q.events(0, []);
    q.reduced = true;
    q.events(512, []);
    q.measured(0, 4);
    q.reduced = false;
    q.events(1024, []);
    q.measured(512, .1);
    expect(q.defaultMs).toBe(4);
    q.measured(1024, 2);
    expect(q.defaultMs).toBeCloseTo(3.9);
    q.events(1536, [{t:1610,kind:'param',id:'quality',value:0}, {t:1750,kind:'param',id:'quality',value:1}]);
    q.measured(1536, 1);
    q.measured(1024, 100);
    expect(q.defaultMs).toBeCloseTo(3.9);
    q.events(2048, []);
    q.reset(1);
    q.measured(2048, 4);
    expect(q.defaultMs).toBeUndefined();
  });

  it('preserves timed automation and restores the last requested tier on opt-out', () => {
    expect(LiveQuality.from([{ ...QUALITY_PARAM, options: ['A', 'B', 'C'] }])).toBeUndefined();
    const q = LiveQuality.from([QUALITY_PARAM])!;
    const events = [{ t: 12, kind: 'on', note: 50, vel: 1 }, { t: 27, kind: 'param', id: 'quality', value: 2 }] as const;
    expect(q.events(0, [])).toEqual([]);
    q.reduced = true;
    expect(q.events(10, events)).toEqual([{ t: 10, kind: 'param', id: 'quality', value: 0 }, events[0], { ...events[1], value: 1 }]);
    expect(events[1].value).toBe(2);
    q.reduced = false;
    expect(q.events(512, [])).toEqual([{ t: 512, kind: 'param', id: 'quality', value: 2 }]);
    expect(q.events(1024, [])).toEqual([]);
    q.reset(0);
    expect(q.eligible).toBe(false);
    expect(q.atDefaultTier).toBe(false);
  });

  it('reduces one costly module after sustained pressure and restores it after recovery', () => {
    const governor = new LoadGovernor(48000, 512, 8);
    const policy = new AdaptiveQualityPolicy();
    const loud = LiveQuality.from([QUALITY_PARAM])!;
    const other = LiveQuality.from([QUALITY_PARAM])!;
    policy.setEnabled(true, governor, [loud, other]);

    const update = (now: number, loudMs: number, otherMs: number) => {
      governor.update(now, standard, [
        { track: 0, kind: 'poly', ms: loudMs, reduced: loud.reduced, defaultTier: loud.atDefaultTier },
        { track: 1, kind: 'poly', ms: otherMs, reduced: other.reduced, defaultTier: other.atDefaultTier },
      ]);
      policy.update(now, governor, [{ quality: loud, ms: loudMs }, { quality: other, ms: otherMs }]);
    };

    for (const now of [100, 350, 600, 850, 1100]) update(now, 10, 8);
    expect(loud.reduced).toBe(true);
    expect(other.reduced).toBe(false);
    expect(loud.events(0, [])).toEqual([{ t: 0, kind: 'param', id: 'quality', value: 0 }]);

    update(2100, 10, 8);
    expect(other.reduced).toBe(false);
    expect(governor.report.reduced).toBe(1);
    update(3300, 0.1, 0.1);
    update(5300, 0.1, 0.1);
    expect(loud.reduced).toBe(true);
    update(7300, 0.1, 0.1);
    expect(loud.reduced).toBe(false);
    expect(loud.events(512, [])).toEqual([{ t: 512, kind: 'param', id: 'quality', value: 1 }]);

    loud.reduced = other.reduced = true;
    policy.setEnabled(false, governor, [loud, other]);
    expect(governor.adaptiveQuality).toBe(false);
    expect(loud.reduced || other.reduced).toBe(false);
  });
});
