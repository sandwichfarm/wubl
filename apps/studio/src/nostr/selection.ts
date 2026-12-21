/**
 * The Publish window's ticks: which rows go, which are locked in because a ticked row names them, and the plan
 * panel's rough estimates. Pure (no Svelte, no nostr code) so the window stays light and this is unit-tested.
 */
import type { AssetKind } from './assets.ts';

export interface SelectableItem {
  key: string;
  kind: AssetKind;
  title: string;
  /** Whether PUBLISH would send it (draft, modified, partial, failed). */
  send: boolean;
  /** Keys of the assets this one depends on (`Asset.dependsOn`). */
  dependsOn: readonly string[];
  files: readonly { sha256: string; size: number }[];
  /** Events it signs (a module is a manifest and a listing). */
  events: number;
}

/** What the song's own event names (`a` links): modules and samples. Clips point at the song instead; presets go on their own. */
const SONG_NAMES: ReadonlySet<AssetKind> = new Set(['module', 'sample']);

/** The keys a ticked item takes with it: the song names its linked parts; a part names what it depends on. */
export function namesOf(item: SelectableItem, byKey: ReadonlyMap<string, SelectableItem>): string[] {
  return item.dependsOn.filter(k => { const d = byKey.get(k); return !!d && (item.kind !== 'song' || SONG_NAMES.has(d.kind)); });
}

export interface Selection {
  /** Keys that go (ticked by the person, or locked in). */
  ticked: Set<string>;
  /** Locked-in keys → title of the ticked row that names them (the hint). */
  locked: Map<string, string>;
}

/**
 * Everything that would send is ticked unless the person unticked it; a ticked row's named parts that still need
 * sending are locked in (ticked, disabled) even if unticked, so a published event never names a part that is not out.
 * Untick the song to publish its parts alone.
 */
export function selectionOf(items: readonly SelectableItem[], unticked: ReadonlySet<string>): Selection {
  const byKey = new Map(items.map(i => [i.key, i]));
  const ticked = new Set(items.filter(i => i.send && !unticked.has(i.key)).map(i => i.key));
  const locked = new Map<string, string>();
  const todo = [...ticked];
  while (todo.length) {
    const item = byKey.get(todo.pop()!)!;
    for (const k of namesOf(item, byKey)) {
      const dep = byKey.get(k)!;
      if (!dep.send) continue;
      if (!locked.has(k)) locked.set(k, item.title);
      if (!ticked.has(k)) { ticked.add(k); todo.push(k); }
    }
  }
  return { ticked, locked };
}

/** Assumed upload rate for the estimate (bytes per second): a modest home uplink. */
export const ASSUMED_UPLOAD_BPS = 2_000_000;
/** Assumed seconds per event sent (relay round trip, pacing). */
export const SECONDS_PER_EVENT = 0.3;

export interface Estimate {
  /** Ticked rows. */
  items: number;
  /** Distinct files to upload, their bytes, and bytes across every server. */
  files: number;
  bytes: number;
  uploadBytes: number;
  uploadSeconds: number;
  /** Events: parts first, then the song, then the mix and stems that link to it; `events` is what the signer is asked for (plus one upload permit if files). */
  partEvents: number;
  songEvents: number;
  releaseEvents: number;
  releases: number;
  events: number;
  sendSeconds: number;
  song: boolean;
}

/** Rough plan numbers for the ticked rows and this many Blossom servers (before HEAD checks skip files already there). */
export function estimateOf(items: readonly SelectableItem[], ticked: ReadonlySet<string>, servers: number): Estimate {
  const chosen = items.filter(i => ticked.has(i.key));
  const files = new Map<string, number>();
  for (const i of chosen) for (const f of i.files) files.set(f.sha256, f.size);
  const bytes = [...files.values()].reduce((n, s) => n + s, 0);
  const uploadBytes = bytes * Math.max(1, servers);
  const songEvents = chosen.filter(i => i.kind === 'song').reduce((n, i) => n + i.events, 0);
  const releases = chosen.filter(i => i.kind === 'stems' || i.kind === 'mix');
  const releaseEvents = releases.reduce((n, i) => n + i.events, 0);
  const partEvents = chosen.filter(i => i.kind !== 'song').reduce((n, i) => n + i.events, 0) - releaseEvents;
  const events = partEvents + songEvents + releaseEvents;
  return {
    items: chosen.length, files: files.size, bytes, uploadBytes, uploadSeconds: files.size ? uploadBytes / ASSUMED_UPLOAD_BPS : 0,
    partEvents, songEvents, releaseEvents, releases: releases.length, events, sendSeconds: events * SECONDS_PER_EVENT, song: songEvents > 0,
  };
}

/** "~40 s", "~3 min", "~1 h"; "<1 s" for tiny jobs. */
export function roughDuration(seconds: number): string {
  if (seconds < 1) return '<1 s';
  if (seconds < 90) return `~${Math.max(5, Math.round(seconds / 5) * 5)} s`;
  if (seconds < 5400) return `~${Math.round(seconds / 60)} min`;
  return `~${Math.round(seconds / 3600)} h`;
}

const CHUNK = 2 * 1024 * 1024;
/** What a song's tree adds, before it is built: parts are counted closely, not exactly (folders add a few). */
export function treeEstimate(files: readonly { size: number }[], unlisted: boolean) {
  const long = files.filter(f => f.size > CHUNK), chunks = files.reduce((n, f) => n + Math.ceil(f.size / CHUNK), 0);
  const tree = unlisted || long.length > 0 || files.length > 150;
  return { tree, parts: tree ? chunks + long.length + 1 + Math.ceil(files.length / 174) : files.length,
    /** Sent whole as well as in parts, because older apps read only whole files. */
    twice: !unlisted && files.length <= 150 ? { files: long.length, bytes: long.reduce((n, f) => n + f.size, 0) } : { files: 0, bytes: 0 } };
}
