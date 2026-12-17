import type { TorrentIndex } from './directory.ts';
import { byReleaseId, type Query } from './queries.ts';
import { address, check, isUInt, itemTypes, kinds, releaseId } from './wire.ts';

const types = [...itemTypes, 'track', 'album'] as const;
const formats = ['FLAC', 'WAV', 'AIFF', 'OGG', 'MP3', 'MIDI', 'HTML'] as const;
const musicalKey = /^[A-G][#b]?m?$/;
export type ReleaseType = typeof types[number];

export interface ReleaseNameFields {
  artist: string;
  title: string;
  bpm?: number;
  key?: string;
  format?: typeof formats[number];
  bits?: number;
  khz?: number;
}

export interface ParsedReleaseName extends ReleaseNameFields {
  type: ReleaseType;
  kind: number;
  rid: string;
}

// Latin letters with no ASCII decomposition in Unicode normalization.
const folds: Record<string, string> = {
  Æ: 'AE', æ: 'ae', Œ: 'OE', œ: 'oe', Ø: 'O', ø: 'o', Ð: 'D', ð: 'd', Đ: 'D', đ: 'd',
  Ł: 'L', ł: 'l', Þ: 'Th', þ: 'th', ẞ: 'SS', ß: 'ss', ı: 'i',
};

function word(input: string) {
  return Array.from(input.normalize('NFKD'), c => folds[c] ?? c).join('')
    .replace(/[ -]/g, '.').replace(/[^A-Za-z0-9._+]/g, '').replace(/\.+/g, '.')
    .replace(/^\./, '').slice(0, 48).replace(/\.$/, '') || 'Untitled';
}

/** The item coordinate fixes both TYPE and rid. Neither depends on this version's filename or title. */
export function releaseName(coordinate: string, input: ReleaseNameFields): string {
  const { kind, identifier } = address(coordinate);
  const type = types.find(t => kinds[t] === kind);
  check(type && identifier?.trim(), 'Expected an item coordinate');
  const { artist, title, bpm, key, format, bits, khz } = input;
  const parts = [word(artist), word(title), type.toUpperCase()];
  if (bpm !== undefined) {
    check(Number.isFinite(bpm) && bpm >= 0 && Math.round(bpm) <= 999, 'Invalid release tempo');
    parts.push(Math.round(bpm) + 'BPM');
  }
  if (key !== undefined) {
    check(typeof key === 'string' && musicalKey.test(key), 'Invalid release key');
    parts.push(key);
  }
  if (format !== undefined) {
    check(formats.includes(format), 'Invalid release format');
    parts.push(format);
  }
  if (bits !== undefined) {
    check(isUInt(bits) && bits <= 99, 'Invalid bit depth');
    parts.push(bits + 'BIT');
  }
  if (khz !== undefined) {
    check(isUInt(khz) && khz <= 999, 'Invalid sample rate');
    parts.push(String(khz).padStart(2, '0') + 'KHZ');
  }
  // With both words capped at 48 ASCII bytes, even all five facets fit below 200 bytes.
  return [...parts, 'WUBL', releaseId(coordinate)].join('-');
}

function validWord(value?: string): value is string {
  return !!value && value.length <= 48 && /^[A-Za-z0-9_+]+(?:\.[A-Za-z0-9_+]+)*$/.test(value);
}

/** Consume each optional facet once in wire order. Reject leftovers, including duplicate or reordered fields. */
export function parseReleaseName(name: string): ParsedReleaseName {
  check(typeof name === 'string' && name.length <= 200 && /^[!-~]+$/.test(name), 'Invalid release name');
  const [artist, title, token, ...fields] = name.split('-');
  const type = types.find(t => t.toUpperCase() === token);
  const rid = fields.pop();
  check(validWord(artist) && validWord(title) && type && fields.pop() === 'WUBL'
    && rid && /^[0-9a-f]{12}$/.test(rid), 'Invalid release name');
  const result: ParsedReleaseName = { artist, title, type, kind: kinds[type], rid };
  const take = (pattern: RegExp) => pattern.test(fields[0] ?? '') ? fields.shift() : undefined;
  const bpm = take(/^\d{1,3}BPM$/);
  const key = take(musicalKey);
  if (bpm) result.bpm = Number.parseInt(bpm, 10);
  if (key) result.key = key;
  const format = formats.find(f => f === fields[0]);
  if (format) { result.format = format; fields.shift(); }
  const bits = take(/^\d{1,2}BIT$/);
  const khz = take(/^\d{2,3}KHZ$/);
  if (bits) result.bits = Number.parseInt(bits, 10);
  if (khz) result.khz = Number.parseInt(khz, 10);
  check(!fields.length, 'Invalid release facets');
  return result;
}

/** A name narrows discovery. parseEvent validates the signature and recomputes rid from the address. */
export function byReleaseName(name: string, expectedCoordinate?: string): Query {
  const { rid, kind } = parseReleaseName(name);
  const query = byReleaseId(rid, expectedCoordinate);
  return {
    filters: query.filters.map(f => ({ ...f, kinds: [kind] })),
    accept: entry => entry.event.kind === kind && query.accept!(entry),
  };
}

/** Spread into torrentIndex for its paired NIP-35 tcat and newznab tags. PACK alone cannot imply samples. */
export function releaseCategory(type: ReleaseType, { lossless = false, samplePack = false } = {}):
  Pick<TorrentIndex, 'category' | 'lossless'> {
  check(types.includes(type) && (!samplePack || type === 'pack'), 'Invalid release category');
  if (type === 'track' || type === 'album') return { category: lossless ? 'music,lossless' : 'music', lossless };
  return { category: type === 'sample' || samplePack ? 'samples' : type, lossless };
}
