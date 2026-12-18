import { describe, expect, it } from 'vitest';
import { emptyProject, LIVE, newRegion, TICKS_PER_BAR, type Project } from '@wubl/engine';
import { freezeTracks, incomplete, laneEnd, OWN_STALL_MS, RenderError, RenderWatch, STALL_MS, trimSilence } from '../src/audio/render-watch.ts';

describe('RenderWatch: a slow render is not a stalled one (#94)', () => {
  it('never stalls while blocks keep coming back, however long the render takes', () => {
    const w = new RenderWatch(0);
    // Ten minutes of a render that hands back one block every 900 ms (far slower than real time), checked every 100 ms.
    for (let t = 0; t <= 600_000; t += 100) {
      if (t % 900 === 0) w.progress(t);
      expect(w.stalled(t)).toBe(false);
    }
  });

  it('stalls once no block has come back for the stall time', () => {
    const w = new RenderWatch(0);
    w.progress(1000);
    let t = 1000;
    for (; t <= 1000 + STALL_MS; t += 50) expect(w.stalled(t)).toBe(false);
    expect(w.stalled(t + 50)).toBe(true);
    expect(w.sinceProgress(t + 50)).toBeGreaterThan(STALL_MS);
  });

  it('a module that never answers stalls the render within the stall time (bounded)', () => {
    const w = new RenderWatch(0);
    let t = 0;
    while (!w.stalled(t)) t += 10;
    expect(t).toBeGreaterThan(STALL_MS);
    expect(t).toBeLessThanOrEqual(STALL_MS + 20);
    expect(w.sinceProgress(t)).toBeNull();
  });

  it('time the page itself was stalled (a long task, a throttled tab) is not held against the modules', () => {
    const w = new RenderWatch(0);
    w.progress(0);
    expect(w.stalled(100)).toBe(false);
    // Our own check came 30 s late: the modules' answers could not be handled meanwhile either.
    expect(w.stalled(30_100)).toBe(false);
    // From there the clock runs as usual.
    let t = 30_100;
    while (!w.stalled(t)) t += 100;
    expect(t - 30_100).toBeGreaterThan(STALL_MS - OWN_STALL_MS);
  });

  it('RenderError carries its diagnostic', () => {
    const e = new RenderError('x', { ok: false, error: 'render_timeout', render_id: 'render_1', stage: 'rendering', progress: { rendered_frames: 1, total_frames: 2, last_completed_block: 0, outstanding_blocks: 1, last_response_ms_ago: 5001, elapsed_ms: 7000 }, timeout_ms: STALL_MS, retryable: true });
    expect(e).toBeInstanceOf(Error);
    expect(e.diagnostic.error).toBe('render_timeout');
  });
});

/** Four tracks; track 2's instrument hears track 1, track 1's hears track 0; track 3 hears the live input. */
function chained(): Project {
  const p = emptyProject();
  const ids = p.tracks.map((t) => t.id);
  const tracks = p.tracks.map((t, i) => ({
    ...t,
    instrument: { id: `i${i}`, kind: 'poly', params: {}, ...(i === 2 ? { sidechain: ids[1] } : i === 1 ? { sidechain: ids[0] } : i === 3 ? { sidechain: LIVE } : {}) },
  }));
  return { ...p, tracks };
}

describe('what a freeze renders', () => {
  it('a track alone when it hears no sidechain', () => {
    expect([...freezeTracks(chained(), 0)]).toEqual([0]);
  });

  it('the track and its sidechain sources, followed transitively', () => {
    expect([...freezeTracks(chained(), 2)].sort()).toEqual([0, 1, 2]);
  });

  it('a live-input sidechain adds no track', () => {
    expect([...freezeTracks(chained(), 3)]).toEqual([3]);
  });

  it('a one-bar track in a long song renders to the end of its own last region, not the song', () => {
    const p = chained();
    const lanes = p.tracks.map((_, i) => (i === 0 ? [newRegion(0, 0, TICKS_PER_BAR)] : [newRegion(0, 0, 4 * TICKS_PER_BAR), newRegion(0, 140 * TICKS_PER_BAR, 4 * TICKS_PER_BAR)]));
    const arrangement = { ...(p.arrangement ?? { lanes: [] }), lanes };
    expect(laneEnd(arrangement as Project['arrangement'], 0)).toBe(TICKS_PER_BAR);
    expect(laneEnd(arrangement as Project['arrangement'], 1)).toBe(144 * TICKS_PER_BAR);
    expect(laneEnd(arrangement as Project['arrangement'], 9)).toBe(0);
  });
});

describe('trimSilence', () => {
  const stereo = (frames: number, lastSound: number) => {
    const x = new Float32Array(frames * 2);
    for (let f = 0; f <= lastSound; f++) { x[f * 2] = 0.5; x[f * 2 + 1] = -0.5; }
    return x;
  };

  it('cuts trailing silence after a margin', () => {
    const out = trimSilence(stereo(10_000, 999), 100, 1e-6, 256);
    expect(out.length >> 1).toBe(1000 + 256);
  });

  it('never cuts into the body', () => {
    const out = trimSilence(stereo(10_000, 99), 5000);
    expect(out.length >> 1).toBe(5000);
  });

  it('keeps audio that sounds to the end', () => {
    const x = stereo(1000, 999);
    expect(trimSilence(x, 0)).toBe(x);
  });
});

describe('incomplete: a render that only looks whole', () => {
  const whole = { stoppedAt: null, songFrames: 360 * 48000, partialBlocks: [], blockFrames: 128, sampleRate: 48000 };
  it('passes a whole render', () => expect(incomplete(whole)).toBeNull());
  it('names where the song stopped', () => expect(incomplete({ ...whole, stoppedAt: 236 * 48000 })).toBe('the song stopped at 3:56 of 6:00 while rendering; nothing was saved'));
  it('a stop at the end of the song is the song ending', () => expect(incomplete({ ...whole, stoppedAt: 360 * 48000 })).toBeNull());
  it('names where audio is missing', () => expect(incomplete({ ...whole, partialBlocks: [75000, 37500] })).toMatch(/^audio is missing from 1:40 on/));
});
