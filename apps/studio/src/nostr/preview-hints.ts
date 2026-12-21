/** Compact, optional display hints for public items. A signed hint can still disagree with the audio. */
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import type { Project } from '@wubl/engine';

/** Bins in a waveform hint. A published mix measures its own the same way (mix-encode.ts). */
export const BINS = 192;
export interface WavePreview { frames: number; peaks: Uint8Array }
export const wavePreview = (pcm: Float32Array): WavePreview => ({ frames: pcm.length / 2, peaks: waveform(pcm) });

/** Peak of either channel in each time bin. Apply clip gain before quantizing, so quiet details survive a boost. */
export function waveform(pcm: Float32Array, gain = 1, reverse = false): Uint8Array {
  const peaks = new Uint8Array(BINS), frames = Math.floor(pcm.length / 2);
  if (!frames) return peaks;
  for (let i = 0; i < BINS; i++) {
    const start = Math.floor(i * frames / BINS);
    // A very short one-shot may have fewer frames than bins. Repeat frames instead of leaving gaps.
    const end = Math.max(start + 1, Math.floor((i + 1) * frames / BINS));
    const lo = reverse ? frames - end : start, hi = reverse ? frames - start : end;
    let peak = 0;
    for (let j = lo * 2; j < hi * 2; j++) {
      const x = Math.abs(pcm[j]!);
      if (x > peak && Number.isFinite(x)) peak = x;
    }
    peaks[i] = Math.round(Math.min(1, peak * gain) * 255);
  }
  return peaks;
}

/** Always for the whole file, including when a clip plays only a region of it. */
export const waveformTag = (hash: string, peaks: Uint8Array): string[] => ['waveform', hash, bytesToHex(peaks)];

function single(tags: string[][], name: string): string[] | undefined {
  let found: string[] | undefined;
  for (const t of tags) if (t[0] === name) {
    if (found) return;
    found = t;
  }
  return found;
}

/** Only decode a visible item's hint. Duplicate, malformed or unrelated hints count as absent. */
export function readWaveform(tags: string[][], hash: string): Uint8Array | undefined {
  const tag = single(tags, 'waveform'), hex = tag?.[2];
  if (tag?.length !== 3 || tag[1] !== hash || !/^[a-f0-9]{64}$/.test(hash)
    || hex?.length !== BINS * 2 || !/^[a-f0-9]+$/.test(hex)) return;
  return hexToBytes(hex);
}

const LANES = 16, COLUMNS = 32;
export interface Activity { kind: 'timeline' | 'scenes'; rows: Uint8Array[] }

/** Up to 16 populated tracks. Bit 0 is the first time bin (timeline) or slot (scenes). */
export function activityTag(p: Project, end: number): string[] | undefined {
  const rows: string[] = [];
  let width = end > 0 ? COLUMNS : 0;
  for (const [i, track] of p.tracks.entries()) {
    if (track.group) continue;
    let mask = 0;
    if (end > 0) {
      for (const r of p.arrangement?.lanes[i] ?? []) {
        const first = Math.max(0, Math.floor(r.startTick * COLUMNS / end));
        const after = Math.min(COLUMNS, Math.ceil((r.startTick + r.lengthTicks) * COLUMNS / end));
        for (let x = first; x < after; x++) mask |= 1 << x;
      }
    } else {
      for (let x = 0; x < track.slots.length && x < COLUMNS; x++) if (track.slots[x]) {
        mask |= 1 << x;
        width = Math.max(width, x + 1);
      }
    }
    if (mask) rows.push((mask >>> 0).toString(16).padStart(8, '0'));
    if (rows.length === LANES) break;
  }
  if (rows.length) return ['activity', end > 0 ? 'timeline' : 'scenes', String(width), ...rows];
}

export function readActivity(tags: string[][]): Activity | undefined {
  const tag = single(tags, 'activity');
  if (!tag || tag.length < 4 || tag.length > 3 + LANES) return;
  const kind = tag[1], width = Number(tag[2]);
  if ((kind !== 'timeline' && kind !== 'scenes') || !Number.isInteger(width) || String(width) !== tag[2]
    || width < 1 || width > COLUMNS || (kind === 'timeline' && width !== COLUMNS)) return;
  const rows: Uint8Array[] = [];
  for (const hex of tag.slice(3)) {
    if (!/^[a-f0-9]{8}$/.test(hex)) return;
    const mask = Number.parseInt(hex, 16);
    if (!mask || mask >= 2 ** width) return;
    rows.push(Uint8Array.from({ length: width }, (_, x) => (mask >>> x) & 1));
  }
  return { kind, rows };
}
