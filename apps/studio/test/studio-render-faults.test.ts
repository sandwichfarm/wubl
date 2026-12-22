import { expect, it, vi } from 'vitest';
import { MAX_REPORT_ENTRIES, type ReportMessage } from '@wubl/protocol';
import { BLOCK } from '../src/audio/backend.ts';
import { INIT_MS, STALL_MS } from '../src/audio/render-watch.ts';
import { attach, instrument, playable, rig } from './simulated-studio.ts';

const lead = { id: 'lead', kind: 'poly', params: {} };
const whole = [{ only: null }];
const isolate = new Set([0]);
const excerpt = { endTick: 120 };

function adjustments(t0: number): ReportMessage {
  const entries = Array.from({ length: MAX_REPORT_ENTRIES }, (_, i) => ({
    kind: 'adjusted' as const, detail: 'Reduced overlap', event: i, ...(i ? { frame: t0 + i } : {}),
  }));
  return {
    type: 'report', t0, frames: BLOCK, entries, dropped: 2,
    summary: { inferred: 0, adjusted: entries.length + 2, infeasible: 0, limited: 0 },
  };
}

it('rebases performance reports to the bounce, excludes late playback and counts overflow without dropping audio', async () => {
  const { studio } = rig(playable(lead));
  const pad = await attach(studio, lead, { ...instrument, reports: true });
  studio.scheduler.frontier = 8 * BLOCK;
  let sent = 0;
  pad.respond(({ t0, frames }) => {
    if (!sent) pad.reply(adjustments(t0 - BLOCK));
    if (sent++ < 4) pad.reply(adjustments(t0));
    return new Float32Array(frames * 2).fill(0.125);
  });
  const bounce = await studio.renderBuffers({ endTick: 480 }, 0, whole);
  expect(bounce.pcm[0]!.some(x => x > 0)).toBe(true);
  expect(bounce.reports).toHaveLength(1);
  const report = bounce.reports[0]!;
  const adjusted = 4 * (MAX_REPORT_ENTRIES + 2);
  expect(report).toMatchObject({ id: lead.id, track: 0, slot: 0, summary: { adjusted }, dropped: adjusted - 1000 });
  expect(report.entries).toHaveLength(1000);
  expect(report.entries[0]!.frame).toBe(0);
  expect(report.entries[MAX_REPORT_ENTRIES + 1]!.frame).toBe(BLOCK + 1);
  expect(report.entries[999]!.frame).toBe(3 * BLOCK + 999 % MAX_REPORT_ENTRIES);
});

it('refuses to freeze a chain with an unmounted enabled effect and identifies its original slot', async () => {
  const removed = { id: 'delay', kind: 'fx-delay', params: {} };
  const skipped = { id: 'filter', kind: 'fx-eq', params: {}, bypass: true };
  const { studio } = rig(playable(lead, [skipped, removed]));
  const pad = await attach(studio, lead);
  const render = vi.fn();
  pad.respond(render);
  const file = studio.renderBuffers(excerpt, 0, [{ only: isolate }], undefined, { isolate });
  await expect(file).rejects.toMatchObject({ diagnostic: {
    stage: 'initialising', error: 'module_not_ready', retryable: true,
    module: { id: removed.id, chain: 2, where: 'track 1' },
  } });
  expect(render).not.toHaveBeenCalled();
  expect(studio.exporting).toBe(false);
});

it('stops a previously ready module that never answers the render reset', async () => {
  const { studio } = rig(playable(lead));
  const pad = await attach(studio, lead);
  const file = studio.renderBuffers(excerpt, 0, [{ only: isolate }], undefined, { isolate });
  const failure = expect(file).rejects.toMatchObject({ diagnostic: {
    error: 'module_not_ready', stage: 'initialising', module: { id: lead.id }, retryable: true,
  } });
  await Promise.all([failure, vi.advanceTimersByTimeAsync(INIT_MS)]);
  expect(pad.session.info).toMatchObject({ status: 'stopped', error: 'not ready again after a render' });
  expect(studio.exporting).toBe(false);
});

it('rejects the whole bounce on a mid-render processor fault and releases all pending requests', async () => {
  const { studio } = rig(playable(lead));
  const pad = await attach(studio, lead);
  let count = 0;
  pad.respond(({ frames }) => {
    if (++count === 1) return new Float32Array(frames * 2).fill(0.125);
    pad.reply({ type: 'fault', message: 'processor stopped' });
    return undefined;
  });
  await expect(studio.renderBuffers(excerpt, 0, whole)).rejects.toMatchObject({ diagnostic: {
    error: 'module_stopped', stage: 'rendering', module: { id: lead.id, name: instrument.name }, retryable: false,
  } });
  expect(count).toBe(2);
  expect(pad.session.outstanding).toBe(0);
  expect(pad.session.info.error).toContain('processor stopped');
  expect(studio.exporting).toBe(false);
});

it('names the silent module after the drain timeout and allows a healthy second bounce', async () => {
  const { studio } = rig(playable(lead));
  const pad = await attach(studio, lead);
  pad.respond(() => undefined);
  const file = studio.renderBuffers(excerpt, 0, whole);
  const failure = expect(file).rejects.toMatchObject({ diagnostic: {
    error: 'render_timeout', stage: 'draining', timeout_ms: STALL_MS, retryable: true,
    module: { id: lead.id, kind: lead.kind, where: 'track 1' },
    progress: { rendered_frames: 0, last_response_ms_ago: null },
  } });
  await Promise.all([failure, vi.advanceTimersByTimeAsync(STALL_MS + 5)]);
  expect(pad.session.outstanding).toBe(0);
  expect(studio.exporting).toBe(false);
  pad.respond(({ frames }) => new Float32Array(frames * 2).fill(0.25));
  const retry = await studio.renderBuffers(excerpt, 0, whole);
  expect(retry.skipped).toEqual([]);
  expect(retry.pcm[0]![0]).toBeGreaterThan(0);
});
