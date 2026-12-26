import { describe, expect, it, vi } from 'vitest';
import { LoadGovernor } from '../src/audio/load.ts';
import { StartupPacing } from '../src/audio/startup-pacing.ts';

const block = 512;
function fixture(rings = 1, serial = false) {
  const song = { frontier: 0, playing: true };
  const load = new LoadGovernor(48000, block, 8);
  const frames: number[] = [];
  const pump = vi.fn((frame: number, target: number, restart?: number) => {
    if (song.frontier < frame) song.frontier = restart ?? frame;
    while (song.frontier < target) {
      frames.push(song.frontier);
      load.begin(song.frontier, performance.now(), rings);
      song.frontier += block;
    }
  });
  const start = new StartupPacing(block, load, { playing: () => song.playing ? song : undefined, returnThroughMaster: () => serial, pump });
  return { song, load, frames, pump, start };
}

describe('startup with pending stopped audition', () => {
  it('counts queued audition on Play but prioritizes the first note and ignores expired or prior song work', async () => {
    const { song, load, frames, start } = fixture();
    song.frontier = 5 * block;
    load.begin(0, 0, 1, true); // Expired at the current clock.
    load.begin(2 * block, 0, 1); // Earlier song, not audition.
    load.begin(3 * block, 0, 1, true);
    load.begin(4 * block, 0, 1, true);
    start.clock(block, 8 * block);
    expect(frames).toEqual([5 * block]);
    expect(load.inFlightSince(5 * block)).toBe(1);
    expect(load.inFlightSince(5 * block, block)).toBe(3);
    load.delivered(3 * block);
    await Promise.resolve();
    expect(frames).toHaveLength(1);
    load.delivered(4 * block);
    await Promise.resolve();
    expect(frames).toEqual([5 * block, 6 * block]);
    load.delivered(5 * block);
    await Promise.resolve();
    expect(frames).toEqual([5 * block, 6 * block, 7 * block]);
  });

  it('keeps the existing deadline floor through stalled audition and a serial return', () => {
    const { song, load, frames, start } = fixture(1, true);
    song.frontier = 5 * block;
    load.begin(4 * block, 0, 1, true);
    start.clock(0, 8 * block);
    expect(frames).toEqual([5 * block]);
    start.clock(4 * block, 11 * block);
    expect(frames).toEqual([5 * block, 6 * block, 7 * block]);
  });

});

describe('startup dispatch', () => {
  it('lets early inserts and buses finish before another wave without waiting for a clock tick', async () => {
    const { load, frames, start } = fixture(2);
    load.begin(-block, 0, 1);
    start.clock(0, 4 * block);
    expect(frames).toEqual([0, block]);
    load.delivered(-block);
    load.delivered(0);
    await Promise.resolve();
    expect(frames).toHaveLength(2);
    load.delivered(0);
    expect(frames).toHaveLength(2);
    await Promise.resolve();
    expect(frames).toEqual([0, block, 2 * block]);
    load.delivered(block);
    load.delivered(block);
    await Promise.resolve();
    expect(frames).toEqual([0, block, 2 * block, 3 * block]);
    expect(load.afterDelivery).toBeUndefined();
  });

  it('gives the first return and master a clear path, then resumes normal pacing', async () => {
    const { start, song, load, frames } = fixture(2, true);
    song.frontier = 5 * block;
    start.clock(0, 8 * block);
    expect(frames).toEqual([5 * block]);
    load.delivered(5 * block);
    await Promise.resolve();
    expect(frames).toHaveLength(1);
    load.delivered(5 * block);
    await Promise.resolve();
    await Promise.resolve();
    expect(frames).toEqual([5 * block, 6 * block, 7 * block]);
    expect(load.afterDelivery).toBeUndefined();
  });

  it('never waits for a return at the two-block floor', () => {
    const { start, frames } = fixture(2, true);
    start.clock(0, 4 * block);
    expect(frames).toEqual([0, block]);
    start.clock(block, 5 * block);
    expect(frames).toEqual([0, block, 2 * block]);
  });

  it('respects short horizons and leaves synchronous or empty work unblocked', async () => {
    const { start, song, load } = fixture(0);
    start.clock(0, block);
    expect(song.frontier).toBe(block);
    start.clock(block, 6 * block);
    await Promise.resolve();
    await Promise.resolve();
    expect(song.frontier).toBe(6 * block);
    expect(load.afterDelivery).toBeUndefined();
  });

  it('continues past missing replies, and returns to the full target after the opening', () => {
    const { start, song, frames } = fixture();
    for (let frame = 0; frame < 16 * block; frame += block) {
      const target = frame + 5 * block;
      start.clock(frame, target);
      expect(song.frontier).toBeGreaterThanOrEqual(target - 3 * block);
      expect(song.frontier).toBeLessThanOrEqual(target);
    }
    expect(song.frontier).toBe(20 * block);
    expect(frames).toEqual(Array.from({ length: 20 }, (_, i) => i * block));
  });

  it('defers at most three blocks even when the horizon is long', () => {
    const { start, song } = fixture();
    start.clock(0, 10 * block);
    expect(song.frontier).toBe(7 * block);
    start.clock(block, 11 * block);
    expect(song.frontier).toBe(8 * block);
  });

  it('leaves late-frame restart and loss accounting to the existing pump', () => {
    const { start, pump } = fixture();
    start.clock(4 * block, 9 * block, 6 * block);
    expect(pump).toHaveBeenCalledWith(4 * block, 9 * block, 6 * block);
  });

  it('abandons the opening wave when the frontier rewinds before the first block', () => {
    const { start, song, pump } = fixture();
    song.frontier = 5 * block;
    start.clock(0, 8 * block);
    song.frontier = 2 * block;
    start.clock(block, 8 * block);
    expect(pump).toHaveBeenLastCalledWith(block, 8 * block, undefined);
    expect(song.frontier).toBe(8 * block);
  });

  it.each(['stop', 'reset', 'new clock', 'moved frontier'])('drops a queued refill on %s', async mode => {
    const { start, load, song, pump } = fixture();
    start.clock(0, 4 * block);
    load.delivered(0);
    if (mode === 'stop') song.playing = false;
    if (mode === 'reset') start.reset();
    if (mode === 'new clock') start.clock(block, 2 * block);
    if (mode === 'moved frontier') song.frontier += block;
    pump.mockClear();
    await Promise.resolve();
    expect(pump).not.toHaveBeenCalled();
  });

  it('leaves a delayed wakeup for the next clock if its target has expired', async () => {
    const timer = vi.spyOn(performance, 'now').mockReturnValue(10);
    try {
      const { start, song, load } = fixture();
      start.clock(0, 4 * block);
      load.delivered(0);
      timer.mockReturnValue(300);
      await Promise.resolve();
      expect(song.frontier).toBe(2 * block);
      start.clock(block, 6 * block);
      expect(song.frontier).toBe(6 * block);
    } finally { timer.mockRestore(); }
  });

  it('never applies an expired window to a resumed clock', () => {
    const timer = vi.spyOn(performance, 'now').mockReturnValue(10);
    try {
      const { start, song } = fixture();
      start.clock(0, 4 * block);
      timer.mockReturnValue(300);
      start.clock(block, 6 * block);
      expect(song.frontier).toBe(6 * block);
    } finally { timer.mockRestore(); }
  });

  it('lets a newer clock replace a queued refill and expires exactly at 250 ms', async () => {
    const timer = vi.spyOn(performance, 'now').mockReturnValue(10);
    try {
      const { start, song, load, pump } = fixture();
      start.clock(0, 4 * block);
      load.delivered(0);
      timer.mockReturnValue(259.99);
      start.clock(block, 6 * block, 2 * block);
      await Promise.resolve();
      expect(song.frontier).toBe(3 * block);
      expect(pump).toHaveBeenCalledTimes(2);
      expect(pump).toHaveBeenLastCalledWith(block, 3 * block, 2 * block);
      load.delivered(block);
      timer.mockReturnValue(260);
      await Promise.resolve();
      expect(song.frontier).toBe(3 * block);
      start.clock(block, 6 * block);
      expect(song.frontier).toBe(6 * block);
    } finally { timer.mockRestore(); }
  });

  it('keeps stopped tails rendering and starts a fresh window when play resumes', () => {
    const { start, song } = fixture();
    song.playing = false;
    start.clock(0, 4 * block);
    expect(song.frontier).toBe(4 * block);
    song.playing = true;
    start.clock(4 * block, 8 * block);
    expect(song.frontier).toBe(6 * block);
  });
});
