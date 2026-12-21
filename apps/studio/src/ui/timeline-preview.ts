import { PPQ, type Clip, type Region } from '@wubl/engine';

interface Preview { length: number; offset: number; notes: string; loops: string }

// Store only the last crop per immutable clip. Weak keys permit collection after song edits.
// An editor switch no longer has to rebuild a visible clip from all its notes.
const previews = new WeakMap<Clip, Preview>();
const overview = new WeakMap<readonly Region[], { row: number; path: string }>();
const LIMIT = 600;

function drawRepeat(clip: Clip, preview: Preview, base: number, range: { low: number; high: number }, count: number) {
  const { low, high } = range;
  const length = preview.length;
  if (base > 0) preview.loops += `M${base} 0h${length / 400}v1H${base}Z`;
  if (clip.torus && !(clip.torus.once && base > 0)) {
    for (const e of clip.torus.events) {
      const x = base + e.tick;
      if (x < 0 || x >= length) continue;
      const y = 'body' in e ? (e.body.slot % 5) / 5 : 1;
      preview.notes += `M${x} ${y * 0.86}h${PPQ / 8}v.14H${x}Z`;
      if (++count >= LIMIT) return count;
    }
  }
  for (const note of clip.notes) {
    const x = base + note.tick;
    if (x < 0 || x >= length) continue;
    const y = high === low ? 0.5 : 1 - (note.pitch - low) / (high - low);
    const w = Math.max(PPQ / 8, Math.min(note.dur, length - x));
    preview.notes += `M${x} ${y * 0.86}h${w}v.14H${x}Z`;
    if (++count >= LIMIT) break;
  }
  return count;
}

/** One path for note marks and one for repeat boundaries, independent of the number of SVG nodes. */
export function notePreview(clip: Clip | null, region: Pick<Region, 'lengthTicks' | 'offsetTicks'>) {
  if (!clip || clip.lengthTicks <= 0 || (!clip.notes.length && !clip.torus?.events.length)) return null;
  const offset = region.offsetTicks % clip.lengthTicks;
  const cached = previews.get(clip);
  const length = region.lengthTicks;
  if (cached && cached.length === length && cached.offset === offset) return cached;
  const range = { low: Infinity, high: -Infinity };
  for (const note of clip.notes) {
    range.low = Math.min(range.low, note.pitch);
    range.high = Math.max(range.high, note.pitch);
  }
  const preview = { length, offset, notes:'', loops:'' };
  // Bound repeat markers too. A one-shot Torus clip need not have events on later passes.
  let count = 0, repeats = 0;
  for (let base = -offset; base < length && count < LIMIT && repeats < LIMIT; base += clip.lengthTicks) {
    count = drawRepeat(clip, preview, base, range, count);
    repeats++;
  }
  previews.set(clip, preview);
  return preview;
}

export function overviewPath(row: number, regions: readonly Region[]) {
  if (!regions.length) return '';
  const saved = overview.get(regions);
  if (saved?.row === row) return saved.path;
  let path = '';
  for (const r of regions) path += `M${r.startTick} ${row + 0.12}h${r.lengthTicks}v.76H${r.startTick}Z`;
  overview.set(regions, { row, path });
  return path;
}
