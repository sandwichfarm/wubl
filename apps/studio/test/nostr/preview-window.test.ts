import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PPQ } from '@wubl/engine';
import { PreviewWindow, ROW, visibleRows } from '../../src/nostr/preview-window.ts';
import type { NotePreview, Preview } from '../../src/nostr/preview-reader.ts';
import type { SocialSession } from '../../src/nostr/social-client.ts';
import { grid, pitchRange, seconds, songFiles, songStats, summary } from '../../src/ui/discover-preview.ts';

const row = (n: number) => ({ key: 'clip' + n, revision: 'id' + n, group: 'clips' as const, subtype: 'notes' });
const sample = { key: 'audio', revision: 'id-audio', group: 'samples' as const };
const notes: NotePreview = { kind: 'notes', lengthTicks: 4 * PPQ, notes: [{ tick: 0, pitch: 60, dur: PPQ, vel: 1 }] };
const measured = { kind: 'audio' as const, source: 'local' as const, peaks: new Uint8Array([5, 6]), bytes: 42 };
const reader = () => ({ preview: vi.fn<SocialSession['preview']>().mockResolvedValue(notes) });
const settle = () => vi.advanceTimersByTimeAsync(100);
function delayed() {
  let resolve!: (p: Preview) => void;
  const promise = new Promise<Preview>(done => { resolve = done; });
  return { promise, resolve };
}

describe('visible Discover previews', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('reads only rows intersecting the settled viewport, including partial edges', async () => {
    const list = Array.from({ length: 1000 }, (_, i) => row(i));
    const previews = new PreviewWindow(), s = reader();
    expect(visibleRows(list, 1, 0)).toEqual([]);
    expect(visibleRows(list, -ROW * 3, ROW)).toEqual([]);
    expect(visibleRows(list, -1, ROW)).toEqual([row(0)]);
    expect(visibleRows(list, ROW, ROW)).toEqual([row(1)]);
    expect(visibleRows(list, ROW * 1000, ROW)).toEqual([]);
    for (let i = 0; i < 80; i++) {
      previews.update(s, 'auto', visibleRows(list, i * ROW + 1, ROW * 2));
      await vi.advanceTimersByTimeAsync(10);
    }
    expect(s.preview).not.toHaveBeenCalled();
    await settle();
    expect(s.preview.mock.calls.map(c => c[0])).toEqual(['clip79', 'clip80', 'clip81']);
    previews.update(s, 'auto', [row(80), { ...row(100), group: 'modules' }]);
    await settle();
    expect(s.preview).toHaveBeenCalledTimes(3);
  });

  it('deduplicates Play during dwell and ignores late replies for replaced or hidden results', async () => {
    const p = new PreviewWindow(), s = reader(), first = row(1), next = { ...first, revision: 'new' };
    const old = delayed();
    s.preview.mockReturnValueOnce(old.promise);
    p.update(s, 'auto', [first]);
    const play = p.request(first);
    await settle();
    expect(s.preview).toHaveBeenCalledTimes(1);
    p.update(s, 'auto', [next]);
    expect(s.preview.mock.calls[0]![3]?.signal?.aborted).toBe(true);
    old.resolve(notes);
    expect(await play).toBeUndefined();
    await settle();
    expect([...p.values.keys()]).toEqual(['new']);
    const late = delayed();
    s.preview.mockReturnValueOnce(late.promise);
    p.update(s, 'auto', [row(2)]);
    await settle();
    p.update(s, 'auto', []);
    expect(s.preview.mock.calls[2]![3]?.signal?.aborted).toBe(true);
    late.resolve(notes);
    await settle();
    expect([...p.values.keys()]).toEqual(['new']);
  });

  it('changes only the waveforms on a preference change, but clears everything across accounts', async () => {
    const p = new PreviewWindow(), s = reader(), other = reader();
    const rows = [sample, row(1)];
    const hint = { ...measured, source: 'publisher' as const };
    s.preview.mockResolvedValueOnce(hint).mockResolvedValueOnce(notes).mockResolvedValueOnce(measured);
    p.update(s, 'publisher', rows);
    await settle();
    p.measured(sample, measured);
    expect(p.values.get(sample.revision)?.kind).toBe('audio');
    expect(p.values.get(sample.revision)).toBe(hint);
    p.update(s, 'local', rows);
    expect([...p.values.keys()]).toEqual(['id1']);
    await settle();
    expect(s.preview.mock.calls.map(c => c.slice(0, 3))).toEqual([
      ['audio', 'id-audio', 'publisher'], ['clip1', 'id1', 'publisher'], ['audio', 'id-audio', 'local'],
    ]);
    expect(p.values.get(sample.revision)).toBe(measured);
    p.update(other, 'auto', [row(1)]);
    expect(p.values.size).toBe(0);
    await settle();
    expect(other.preview).toHaveBeenCalledOnce();
    p.update(other, 'auto', [row(2)]);
    p.clear();
    await settle();
    expect(other.preview).toHaveBeenCalledOnce();
    expect(p.values.size).toBe(0);
  });

  it('keeps verified peaks when a slower automatic hint arrives after Play', async () => {
    const p = new PreviewWindow(), s = reader(), hint = delayed();
    s.preview.mockReturnValueOnce(hint.promise);
    p.update(s, 'auto', [sample]);
    await settle();
    p.measured(sample, measured);
    expect(s.preview.mock.calls[0]![3]?.signal?.aborted).toBe(true);
    hint.resolve({ ...measured, source: 'publisher' });
    await settle();
    expect(p.values.get(sample.revision)).toBe(measured);
  });

  it('allows a retry and bounds the cache while keeping the visible item', async () => {
    const p = new PreviewWindow(), s = reader();
    s.preview.mockRejectedValueOnce(new Error('offline'));
    p.update(s, 'auto', [row(0)]);
    await settle();
    expect(p.values.get('id0')).toEqual({ kind: 'error', message: 'offline' });
    expect(await p.request(row(0))).toBe(notes);
    for (let i = 1; i < 100; i++) {
      p.update(s, 'auto', [row(0), row(i)]);
      await settle();
    }
    expect(p.values.size).toBeLessThanOrEqual(64);
    expect(p.values.get('id0')).toBe(notes);
    expect(p.values.get('id99')).toBe(notes);
    expect(p.values.has('id1')).toBe(false);
  });
});

it('formats meter, pitches and available fields without inventing metadata for old publications', () => {
  const clip = { ...notes, sig: '6/8', bpm: 132, lengthTicks: 6 * PPQ };
  expect(grid(clip)).toEqual({ beat: PPQ / 2, bar: PPQ * 3, length: '2 bars' });
  expect(grid({ ...notes, sig: 'invalid' }).length).toBe('1 bar');
  expect(grid({ ...notes, lengthTicks: 1.5 * PPQ }).length).toBe('1.5 beats');
  expect(pitchRange(clip)).toBe('C4');
  expect(summary({ ...row(0), subtitle: 'clip' }, clip)).toEqual(['clip', '2 bars', '1 note', '132 BPM']);
  expect(seconds(0.125)).toBe('125 ms');
  const song = { kind: 'song' as const, samples: 0, modules: 1, files: 2, bytes: 140 };
  expect(songStats(song)).toEqual([['MODULES', 1], ['SAMPLES', 0]]);
  expect(summary({ group: 'songs', subtitle: 'song' }, song)).toEqual(['song', '1 module']);
  expect(songFiles({ ...song, partial: true })).toBe('2 files listed · 140 B');
});
