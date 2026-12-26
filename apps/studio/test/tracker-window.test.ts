import { afterEach, describe, expect, it, vi } from 'vitest';
import { queueTrackerRows, trackerBatch, trackerIndices, trackerSlice } from '../src/ui/tracker-window.ts';

const lanes = (cursor: number, offset = 0, size = 1080) =>
  trackerIndices({ count: 25, offset, size, step: 108, cursor });
const steps = (cursor: number, offset = 0) =>
  trackerIndices({ count: 240, offset, size: 570, step: 19, cursor });

describe('Tracker viewport', () => {
  it('reserves the selected lane and row before revealing the first window', () => {
    expect(trackerSlice(lanes(18), 18, 0)).toEqual([18]);
    expect(trackerSlice(steps(0), 0, 0)).toEqual([0]);
    const shown = lanes(18, 108 * 9);
    expect(shown).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    const rows = trackerSlice(steps(0), 0, trackerBatch(shown.length));
    expect(rows).toEqual([0, 1, 2, 3, 4, 5]);
    expect(shown.length * rows.length).toBe(72);
  });

  it('keeps a distant step editable through wrap, reverse navigation and scroll', () => {
    expect(trackerSlice(steps(239), 239, 4)).toEqual([0, 1, 2, 3, 239]);
    const bottom = steps(0, 19 * 210);
    expect(trackerSlice(bottom, 0, 4)).toEqual([209, 210, 211, 212, 0]);
    expect(trackerSlice(bottom, 0, Infinity)).toBe(bottom);
    expect(trackerSlice(steps(14), 14, 4)).toEqual([0, 1, 2, 3, 14]);
    expect(trackerSlice(steps(14), 14, 15).filter(r => r === 14)).toEqual([14]);
  });

  it('retains the focused button row when ArrowDown crosses an unfinished batch', () => {
    const before = trackerSlice(steps(5), 5, 6);
    const after = trackerSlice(steps(6), 6, 6);
    expect(before).toEqual([0, 1, 2, 3, 4, 5]);
    expect(after).toEqual([...before, 6]);
  });

  it('handles fractional scrolling, empty lanes, a shorter clip and an out-of-date cursor', () => {
    expect(lanes(21, 1079.5, 216)).toEqual([8, 9, 10, 11, 12, 21]);
    expect(trackerIndices({ count: 0, offset: 0, size: 0, step: 19, cursor: 0 })).toEqual([]);
    expect(trackerSlice(lanes(28), 28, 1)).toEqual([0]);
    expect(lanes(4, 4000)).toEqual([4]);
    expect(trackerBatch(0)).toBe(72);
    expect(trackerBatch(80)).toBe(1);
  });
});

describe('Tracker playback fill', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('uses one cancellable task per batch and stops at the last required row', () => {
    vi.useFakeTimers();
    const demand = steps(0).length;
    const columns = 13;
    let limit = trackerBatch(columns);
    const draw = (n: number) => { limit = n; };
    const limits = [limit];
    while (queueTrackerRows({ limit, demand, columns, draw })) {
      expect(vi.getTimerCount()).toBe(1);
      const before = limit;
      vi.advanceTimersByTime(12);
      expect(limit).toBeGreaterThan(before);
      expect((limit - before) * columns).toBeLessThanOrEqual(72);
      limits.push(limit);
    }
    expect(limits).toEqual([5, 10, 15, 20, 25, 30, 35]);
    expect(trackerSlice(steps(0), 0, limit)).toEqual(steps(0));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('discards a superseded callback, adapts to a resize and cancels work on exit', () => {
    vi.useFakeTimers();
    const timers = vi.spyOn(globalThis, 'setTimeout');
    const draw = vi.fn();
    const fill = { limit: 6, demand: 32, columns: 12, draw };
    const cancel = queueTrackerRows(fill);
    const stale = timers.mock.calls[0]![0];
    cancel!();
    expect(vi.getTimerCount()).toBe(0);
    const resized = { ...fill, columns: 18 };
    queueTrackerRows(resized);
    if (typeof stale === 'function') stale();
    expect(draw).not.toHaveBeenCalled();
    vi.advanceTimersByTime(12);
    expect(draw).toHaveBeenCalledExactlyOnceWith(10);
    const exit = queueTrackerRows({ ...resized, limit: 10 });
    exit!();
    expect(queueTrackerRows({ ...resized, limit: Infinity })).toBeUndefined();
    vi.runAllTimers();
    expect(draw).toHaveBeenCalledTimes(1);
  });
});
