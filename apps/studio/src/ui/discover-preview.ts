import { meterBar, meterBeat, validMeter, type MeterPoint } from '@wubl/engine';
import { duration } from '../project-info.ts';
import { noteName } from '../music/theory.ts';
import type { RowView } from '../nostr/social.ts';
import type { NotePreview, SongPreview } from '../nostr/preview-reader.ts';
import type { Thumbnail } from '../nostr/preview-window.ts';

const count = (n: number, label: string) => n + ' ' + label + (n === 1 ? '' : 's');
export const size = (n: number) => n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
export const seconds = (n: number) => n < 1 ? Math.round(n * 1000) + ' ms' : n < 60 ? Number(n.toFixed(2)) + ' s' : duration(n);
const keyName = (s?: string) => s && s[0]!.toUpperCase() + s.slice(1);

export function grid(d: NotePreview) {
  const [beats, unit] = d.sig?.split('/').map(Number) ?? [];
  const hint = { bar: 1, beats, unit } as MeterPoint;
  const meter = validMeter(hint) ? hint : { beats: 4, unit: 4 as const };
  const beat = meterBeat(meter), bar = meterBar(meter);
  const length = d.lengthTicks % bar === 0 ? count(d.lengthTicks / bar, 'bar') : count(Number((d.lengthTicks / beat).toFixed(2)), 'beat');
  return { beat, bar, length };
}

export function pitchRange(d: NotePreview): string {
  let lo = 127, hi = 0;
  for (const n of d.notes) { lo = Math.min(lo, n.pitch); hi = Math.max(hi, n.pitch); }
  return !d.notes.length ? '' : lo === hi ? noteName(lo) : noteName(lo) + '–' + noteName(hi);
}

/** Each field wraps as one piece so a compact list can omit the last field cleanly. */
export function summary(r: Pick<RowView, 'group' | 'subtype' | 'subtitle'>, d?: Thumbnail) {
  if (!d || d.kind === 'error') return [r.subtitle];
  const bpm = d.bpm && d.bpm + ' BPM';
  if (d.kind === 'notes') return [r.subtype === 'drums' ? 'drums' : 'clip', grid(d).length, count(d.notes.length, 'note'), bpm].filter(Boolean);
  if (d.kind === 'audio') return [r.group === 'clips' ? 'audio clip' : 'sample', d.duration && seconds(d.duration), bpm, keyName(d.key), r.group === 'samples' && r.subtype].filter(Boolean);
  return ['song', bpm, keyName(d.key), d.duration && duration(d.duration), d.tracks && count(d.tracks, 'track'),
    d.modules && count(d.modules, 'module'), d.samples && count(d.samples, 'sample')].filter(Boolean);
}

export function songFiles(d: SongPreview) {
  return [count(d.files, 'file') + (d.partial ? ' listed' : ''), size(d.bytes)].join(' · ');
}

export function songStats(d: SongPreview) {
  return Object.entries({
    BPM: d.bpm, KEY: keyName(d.key), METER: d.sig, BARS: d.bars,
    TRACKS: d.tracks, CLIPS: d.clips, MODULES: d.modules, SAMPLES: d.samples,
  }).filter(([, value]) => value !== undefined);
}

export function drawable(d: Thumbnail | undefined) {
  return d?.kind === 'song' ? !!d.activity : d?.kind === 'audio' ? !!d.peaks : d?.kind === 'notes' && !!d.notes.length;
}
