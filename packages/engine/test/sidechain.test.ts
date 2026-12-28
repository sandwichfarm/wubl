import { describe, expect, it } from 'vitest';
import { checkProject, emptyProject, normalizeProject, type Project } from '../src/project.ts';
import { LIVE, LiveFifo, SidechainRouter, resolveSidechains, sidechainChoices } from '../src/sidechain.ts';

/** A project whose tracks i get an instrument listening to `from[i]` (a track index, 'live', a raw id, or undefined). */
function wired(from: (number | 'live' | string | undefined)[]): Project {
  const p = emptyProject();
  return {
    ...p,
    tracks: p.tracks.map((t, i) => {
      const f = from[i];
      const sidechain = typeof f === 'number' ? p.tracks[f]!.id : f;
      return { ...t, instrument: { id: `inst-${i}`, kind: 'poly', params: {}, ...(sidechain !== undefined ? { sidechain } : {}) } };
    }),
  };
}
const src = (p: Project) => resolveSidechains(p).map((s) => (s === null ? null : s.kind === 'live' ? 'live' : s.track));

describe('resolveSidechains', () => {
  it('maps track ids to indices and keeps the live input', () => {
    expect(src(wired([2, undefined, undefined, LIVE]))).toEqual([2, null, null, 'live', null, null, null, null]);
  });

  it('drops self, dangling ids, and tracks without an instrument', () => {
    const p = wired([0, 'trk-gone']);
    expect(src(p).slice(0, 2)).toEqual([null, null]);
    const bare = { ...p, tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, instrument: null } : t)) };
    expect(resolveSidechains(bare)[0]).toBeNull();
  });

  it('breaks a two-track cycle: the lower track keeps its source', () => {
    expect(src(wired([1, 0])).slice(0, 2)).toEqual([1, null]);
  });

  it('breaks a three-track cycle and keeps chains that are not cycles', () => {
    // 0 ← 1 ← 2 ← 0 is a cycle; 4 ← 5 ← 6 is a chain.
    expect(src(wired([1, 2, 0, undefined, 5, 6]))).toEqual([1, 2, null, null, 5, 6, null, null]);
  });

  it('lets many tracks share one source (fan-out is not a cycle)', () => {
    expect(src(wired([undefined, 0, 0, 0]).valueOf() as Project).slice(0, 4)).toEqual([null, 0, 0, 0]);
  });

  it('ignores a sidechain on an effect (instruments only for now)', () => {
    const p = emptyProject();
    const q = { ...p, tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, instrument: { id: 'a', kind: 'poly', params: {} }, effects: [{ id: 'b', kind: 'fx-squash', params: {}, sidechain: p.tracks[1]!.id }] } : t)) };
    expect(resolveSidechains(q)[0]).toBeNull();
  });
});

describe('sidechainChoices', () => {
  it('offers every other track when nothing is wired', () => {
    expect(sidechainChoices(wired([]), 3)).toEqual([true, true, true, false, true, true, true, true]);
  });

  it('refuses tracks that already listen to this one, directly or through others', () => {
    // 1 listens to 0, 2 listens to 1: track 0 may not take 1 or 2.
    const ok = sidechainChoices(wired([undefined, 0, 1]), 0);
    expect(ok.slice(0, 4)).toEqual([false, false, false, true]);
  });

  it("ignores the track's own current choice (re-picking is allowed)", () => {
    expect(sidechainChoices(wired([1]), 0)[1]).toBe(true);
  });
});

describe('project files', () => {
  it('keeps a sidechain through normalize and rejects a non-string', () => {
    const p = wired([2, LIVE]);
    const n = normalizeProject(checkProject(JSON.parse(JSON.stringify(p))) as Project);
    expect(n.tracks[0]!.instrument!.sidechain).toBe(p.tracks[2]!.id);
    expect(n.tracks[1]!.instrument!.sidechain).toBe(LIVE);
    expect(n.tracks[2]!.instrument!.sidechain).toBeUndefined();
    const bad = JSON.parse(JSON.stringify(p));
    bad.tracks[0].instrument.sidechain = 7;
    expect(checkProject(bad)).toBe('bad sidechain');
  });

  it('drops an empty or absurd sidechain string on normalize', () => {
    for (const v of ['', 'x'.repeat(65)]) {
      const p = wired([v]);
      expect('sidechain' in normalizeProject(p).tracks[0]!.instrument!).toBe(false);
    }
  });
});

describe('SidechainRouter', () => {
  const block = (v: number) => new Float32Array(4).fill(v);

  it('calls every waiter once with the delivered block, then forgets it', () => {
    const r = new SidechainRouter();
    const got: (number | null)[] = [];
    r.wait(2, 512, (p) => got.push(p ? p[0]! : null));
    r.wait(2, 512, (p) => got.push(p ? p[0]! : null));
    r.wait(2, 1024, (p) => got.push(p ? p[0]! : null));
    expect(r.wants(2, 512)).toBe(true);
    expect(r.wants(3, 512)).toBe(false);
    r.deliver(2, 512, block(0.5));
    r.deliver(2, 512, block(0.9)); // a duplicate delivery reaches nobody
    expect(got).toEqual([0.5, 0.5]);
    expect(r.pending).toBe(1);
    expect(r.wants(2, 512)).toBe(false);
  });

  it('fails a stopped track with silence, and only that track', () => {
    const r = new SidechainRouter();
    const got: string[] = [];
    r.wait(1, 0, (p) => got.push(`1:${p}`));
    r.wait(4, 0, (p) => got.push(`4:${p === null ? 'null' : 'pcm'}`));
    r.failTrack(1);
    expect(got).toEqual(['1:null']);
    r.deliver(4, 0, block(1));
    expect(got).toEqual(['1:null', '4:pcm']);
  });

  it('fails late blocks (before a frame) and keeps later ones', () => {
    const r = new SidechainRouter();
    const got: number[] = [];
    for (const t0 of [0, 512, 1024]) r.wait(0, t0, () => got.push(t0));
    r.failBefore(1024);
    expect(got).toEqual([0, 512]);
    r.failAll();
    expect(got).toEqual([0, 512, 1024]);
    expect(r.pending).toBe(0);
  });

  it('a waiter that waits again from its callback is kept (chained sidechains)', () => {
    const r = new SidechainRouter();
    const got: string[] = [];
    // Track 2 listens to 1, which listens to 0: 1's render starts when 0 arrives, then 2 waits on 1.
    r.wait(0, 0, () => { got.push('0 done'); r.wait(1, 0, () => got.push('1 done')); });
    r.deliver(0, 0, block(1));
    expect(r.pending).toBe(1);
    r.deliver(1, 0, block(1));
    expect(got).toEqual(['0 done', '1 done']);
  });
});

/** A capture chunk whose left samples count up from `from`. */
function chunk(from: number, n = 128) {
  const pcm = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    pcm[i * 2] = from + i;
    pcm[i * 2 + 1] = -(from + i);
  }
  return pcm;
}

describe('LiveFifo', () => {
  it('is silent until primed to the target, then gives contiguous audio', () => {
    const f = new LiveFifo(512, 2048);
    f.push(chunk(0, 256));
    expect(f.take(0, 256)).toBeNull();
    f.push(chunk(256, 256));
    const a = f.take(256, 256)!;
    const b = f.take(512, 256)!;
    expect([a[0], a[1], a[510], b[0], b[510]]).toEqual([0, -0, 255, 256, 511]);
  });

  it('returns the same block for the same t0 (several devices on one input)', () => {
    const f = new LiveFifo(128, 1024);
    f.push(chunk(0, 512));
    const a = f.take(0, 128);
    expect(a![0]).toBe(0);
    expect(f.take(0, 128)).toBe(a);
    expect(f.take(128, 128)![0]).toBe(128);
  });

  it('re-primes after an underflow instead of inserting gaps mid-stream', () => {
    const f = new LiveFifo(256, 1024);
    f.push(chunk(0, 256));
    expect(f.take(0, 256)).not.toBeNull();
    expect(f.take(256, 256)).toBeNull();
    expect(f.underflows).toBe(1);
    f.push(chunk(256, 128));
    expect(f.take(512, 128)).toBeNull(); // still filling to the target
    f.push(chunk(384, 128));
    expect(f.take(640, 128)![0]).toBe(256);
  });

  it('drops the oldest audio past max, back down to the target', () => {
    const f = new LiveFifo(256, 512);
    for (let k = 0; k < 5; k++) f.push(chunk(k * 128));
    expect(f.overflows).toBe(1);
    expect(f.frames).toBe(256);
    // What is left is the newest audio.
    expect(f.take(0, 128)![0]).toBe(640 - 256);
  });

  it('wraps interleaved chunks, reuses only explicitly supplied memory and retains older blocks', () => {
    const f = new LiveFifo(4, 10);
    f.push(chunk(0, 7));
    const retained = f.take(0, 6)!;
    f.push(chunk(7, 6));
    const destination = new Float32Array(12);
    expect(f.take(6, 6, destination)).toBe(destination);
    expect(f.take(6, 6)).toBe(destination);
    expect(destination).toEqual(chunk(6, 6));
    f.push(chunk(13, 9));
    expect(f.take(12, 6, destination)).toEqual(chunk(12, 6));
    expect(retained).toEqual(chunk(0, 6));
    expect(f.overflows).toBe(0);
  });

  it('keeps the newest frames and counts one overrun for a chunk bigger than the ring', () => {
    const f = new LiveFifo(4, 9);
    f.push(chunk(0, 8));
    f.push(chunk(8, 24));
    expect(f.frames).toBe(4);
    expect(f.overflows).toBe(1);
    expect(f.take(28, 4)).toEqual(chunk(28, 4));
  });

  it('clear() empties and un-primes', () => {
    const f = new LiveFifo(128);
    f.push(chunk(0, 256));
    f.clear();
    expect(f.frames).toBe(0);
    expect(f.take(0, 128)).toBeNull();
  });
});

describe('LiveFifo scheduled restarts', () => {
  it('keeps pre-roll intact when the output clock skips before the first successful read', () => {
    const f = new LiveFifo(4, 16);
    f.push(chunk(10, 2));
    expect(f.take(0, 2)).toBeNull();
    f.resume(2, 6);
    f.push(chunk(12, 2));
    expect(f.take(6, 2)).toEqual(chunk(10, 2));
    expect(f.take(8, 2)).toEqual(chunk(12, 2));
    expect([f.resyncs, f.discardedFrames, f.underflows, f.frames]).toEqual([0, 0, 0, 0]);
  });

  it('drains contiguous audio below the target after cutting a skipped interval exactly once', () => {
    const f = new LiveFifo(4, 16);
    f.push(chunk(0, 10));
    expect(f.take(0, 2)).toEqual(chunk(0, 2));
    f.resume(2, 6);
    expect(f.take(6, 2)).toEqual(chunk(6, 2));
    expect(f.frames).toBe(2);
    expect(f.take(8, 2)).toEqual(chunk(8, 2));
    expect(f.health()).toEqual({ frames: 0, underflows: 0, overflows: 0, resyncs: 1, discardedFrames: 4 });
  });

  it('resumes only a connected reader and shares the current post-gap block', () => {
    const f = new LiveFifo(4, 16);
    const scratch = new Float32Array(2);
    const base = 2 ** 32;
    f.resume(0, base);
    f.push(chunk(0, 9));
    const retained = f.take(base, 1);
    f.resume(base - 1, base + 1);
    f.resume(base + 1, base + 1);
    f.resume(base + 1, base + 5);
    f.resume(base + 1, base + 5);
    expect(f.take(base + 5, 1, scratch)).toBe(scratch);
    expect(f.take(base + 5, 1)).toBe(scratch);
    expect(scratch).toEqual(chunk(5, 1));
    expect(retained).toEqual(chunk(0, 1));
    expect([f.frames, f.resyncs, f.discardedFrames]).toEqual([3, 1, 4]);
    f.clear();
    f.resume(base + 6, base + 9);
    f.push(chunk(31, 4));
    expect(f.take(base + 9, 1)).toEqual(chunk(31, 1));
    expect(f.resyncs).toBe(1);
  });

  it('keeps quiet during a delayed capture burst and shares silence without consuming twice', () => {
    const f = new LiveFifo(4, 16);
    const scratch = chunk(99, 1);
    f.push(chunk(0, 4));
    f.take(0, 1);
    f.resume(1, 5);
    expect(f.take(5, 1, scratch)).toBeNull();
    f.push(chunk(4, 6));
    expect(f.take(5, 1)).toBeNull();
    expect(scratch).toEqual(chunk(99, 1));
    expect(f.take(6, 1, scratch)).toEqual(chunk(6, 1));
    expect([f.underflows, f.overflows, f.discardedFrames, f.frames]).toEqual([1, 0, 5, 3]);
  });

  it('cancels dormant cuts and clears any prior debt or overflow credit across reader timelines', () => {
    const f = new LiveFifo(4, 16);
    f.push(chunk(0, 4));
    f.take(0, 1);
    f.resume(1, 5);
    f.push(chunk(4, 4));
    expect(f.take(6, 1)).toEqual(chunk(1, 1));
    expect([f.resyncs, f.discardedFrames]).toEqual([0, 0]);
    f.resume(7, 15);
    expect(f.take(15, 1)).toBeNull();
    f.push(chunk(8, 2));
    expect(f.take(17, 1)).toEqual(chunk(2, 1));
    expect([f.resyncs, f.discardedFrames, f.underflows]).toEqual([1, 0, 1]);
    f.push(chunk(10, 12));
    expect(f.take(19, 1)).toEqual(chunk(18, 1));
    f.resume(20, 22);
    expect(f.take(22, 1)).toEqual(chunk(21, 1));
    expect([f.overflows, f.discardedFrames]).toEqual([1, 2]);
  });

  it('commits coalesced jumps only at the accepted frontier and keeps the previous cached subscriber', () => {
    const f = new LiveFifo(4, 16);
    f.push(chunk(0, 11));
    const first = f.take(0, 1);
    f.resume(1, 5);
    f.resume(5, 7);
    expect(f.take(0, 1)).toBe(first);
    expect(f.resyncs).toBe(0);
    expect(f.take(7, 1)).toEqual(chunk(7, 1));
    expect([f.resyncs, f.discardedFrames, f.frames]).toEqual([1, 6, 3]);
    f.resume(8, 11);
    f.clear();
    f.push(chunk(40, 4));
    expect(f.take(11, 1)).toEqual(chunk(40, 1));
    expect(f.resyncs).toBe(1);
  });

  it('requires fresh pre-roll when capture never catches the missed intervals', () => {
    const f = new LiveFifo(4, 16);
    f.push(chunk(0, 4));
    f.take(0, 1);
    f.resume(1, 5);
    expect(f.take(5, 1)).toBeNull();
    for (let i = 1; i < 16; i++) {
      f.push(chunk(i + 3, 1));
      expect(f.take(5 + i, 1)).toBeNull();
    }
    f.push(chunk(19, 1));
    expect(f.take(21, 1)).toEqual(chunk(16, 1));
    expect([f.underflows, f.overflows, f.discardedFrames, f.frames]).toEqual([1, 0, 15, 3]);
  });

  it('can play the exact requested interval with no reserve and reports the next starvation', () => {
    const f = new LiveFifo(4, 16);
    f.push(chunk(0, 4));
    f.take(0, 1);
    f.resume(1, 5);
    f.push(chunk(4, 2));
    expect(f.take(5, 1)).toEqual(chunk(5, 1));
    expect([f.frames, f.underflows, f.discardedFrames]).toEqual([0, 0, 4]);
    expect(f.take(6, 1)).toBeNull();
    f.push(chunk(6, 5));
    expect(f.take(7, 1)).toEqual(chunk(7, 1));
    expect([f.frames, f.underflows, f.discardedFrames]).toEqual([3, 1, 5]);
  });

  it('keeps an independent ordinary underflow out of a later restart', () => {
    const f = new LiveFifo(4, 16);
    f.push(chunk(0, 4));
    f.take(0, 4);
    expect(f.take(4, 1)).toBeNull();
    f.push(chunk(4, 4));
    expect(f.take(5, 1)).toEqual(chunk(4, 1));
    f.resume(6, 7);
    expect(f.take(7, 1)).toEqual(chunk(6, 1));
    expect([f.frames, f.underflows, f.discardedFrames]).toEqual([1, 1, 1]);
  });
});
