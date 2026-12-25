/**
 * The project's info: what the musician says about the song (title, authors, tags, about: `Project.name` and
 * `Project.meta`) and what the song says about itself (`songFacts`: bpm, length, tracks…). The facts are never
 * typed or stored as the truth: they are worked out from the song, and the projects library keeps a copy of
 * them next to each project so the list can sort and filter without opening every song.
 *
 * Imports only the engine: no runes, no storage.
 */
import { cleanLicense, compileTempo, contextOf, META_LIMITS, normalizeMeta, returnsOf, songEnd, songFrame, meterMap, type Project, type ProjectMeta, type SongOrigin } from '@wubl/engine';
import { samplesUsed } from './audio-clips.ts';

export interface SongFacts {
  readonly bpm: number;
  readonly swing: number;
  /** The brief's key, until the song can tell its own. */
  readonly key?: string;
  readonly keyFrom?: 'brief';
  /** How long the timeline plays (null: nothing is on the timeline, the song is scenes only). */
  readonly seconds: number | null;
  readonly bars: number | null;
  readonly tracks: number;
  readonly groups: number;
  readonly returns: number;
  readonly clips: number;
  /** Scene rows with at least one clip. */
  readonly scenes: number;
  /** The kinds of module the song uses, most used first. */
  readonly modules: readonly string[];
  readonly samples: number;
}

export function songFacts(p: Project): SongFacts {
  const end = songEnd(p.arrangement);
  const seconds = end > 0 ? Math.round(songFrame(compileTempo(p.arrangement?.tempo ?? [], p.bpm), p.bpm, end, 1000, 0)) / 1000 : null;
  const counts = new Map<string, number>();
  const count = (k: string | undefined) => { if (k) counts.set(k, (counts.get(k) ?? 0) + 1); };
  for (const t of p.tracks) { count(t.instrument?.kind); for (const e of t.effects) count(e.kind); }
  for (const b of returnsOf(p)) for (const e of b.effects) count(e.kind);
  for (const e of p.masterEffects ?? []) count(e.kind);
  const key = contextOf(p).brief?.key;
  return {
    bpm: p.bpm,
    swing: p.swing,
    ...(key ? { key, keyFrom: 'brief' as const } : {}),
    seconds,
    bars: end > 0 ? Math.round((meterMap(p.arrangement?.meter).bar(end) - 1) * 100) / 100 : null,
    tracks: p.tracks.filter((t) => !t.group).length,
    groups: p.tracks.filter((t) => t.group).length,
    returns: returnsOf(p).length,
    clips: p.tracks.reduce((n, t) => n + t.slots.filter(Boolean).length, 0) + (p.arrangement?.lanes.reduce((n, lane) => n + lane.filter((r) => r.clip).length, 0) ?? 0),
    scenes: p.scenes.filter((_, r) => p.tracks.some((t) => t.slots[r])).length,
    modules: [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k),
    samples: samplesUsed(p).size,
  };
}

/** "2:46" */
export function duration(seconds: number | null): string {
  if (seconds === null) return 'scenes only';
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A module kind for people: an address's last part, a module written here as "studio module". */
export function moduleName(kind: string): string {
  if (/^(sha256|flow|wasm):/.test(kind)) return 'studio module';
  const tail = kind.split(/[/:]/).filter(Boolean).pop() ?? kind;
  return tail.length > 18 ? `${tail.slice(0, 17)}…` : tail;
}

/** The fields people and agents write. */
export interface InfoFields { readonly title?: string; readonly authors?: readonly string[]; readonly tags?: readonly string[]; readonly about?: string; readonly license?: string }
/** The fields agents may write. The licence is the musician's (PROJECT INFO), so it is not one of them. */
export const INFO_FIELDS = ['title', 'authors', 'tags', 'about'] as const;
/** Fields that come from the song, and the tool or control that changes each. */
export const SONG_FIELDS: Readonly<Record<string, string>> = {
  bpm: 'transport {"bpm":…} (the BPM chip)',
  swing: 'transport {"swing":…} (the SWING chip)',
  key: 'brief {"action":"set","fields":{"key":…}}',
  seconds: 'the timeline (arrange tools)',
  bars: 'the timeline (arrange tools)',
  length: 'the timeline (arrange tools)',
  tracks: 'the track tools',
  groups: 'the track tools',
  returns: 'the mix tools',
  clips: 'the clip tools',
  scenes: 'the clip tools',
  modules: 'the module tools',
  samples: 'the sample tools',
  created: 'nothing: it is set when the project is made',
  updated: 'nothing: it is set on every save',
};

/** The song with `fields` written into its name and meta; a reason string when a field is bad. */
export function withInfo(p: Project, fields: InfoFields): Project | string {
  let name = p.name;
  if (fields.title !== undefined) {
    name = fields.title.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!name) return 'a project needs a title';
  }
  const raw: Record<string, unknown> = { ...(p.meta ?? {}) };
  if (fields.authors !== undefined) raw.authors = fields.authors;
  if (fields.tags !== undefined) raw.tags = fields.tags;
  if (fields.about !== undefined) raw.about = fields.about;
  if (fields.license !== undefined) {
    if (!cleanLicense(fields.license)) return 'a licence is an SPDX id (CC-BY-4.0) or an https link to one';
    raw.license = fields.license;
  }
  if (typeof raw.about === 'string' && raw.about.length > META_LIMITS.about) return `about is at most ${META_LIMITS.about} characters`;
  const meta = normalizeMeta(raw);
  const { meta: _old, ...rest } = p;
  return { ...rest, name, ...(meta ? { meta } : {}) };
}

/** The song with a licence: its own if it names one, else `license` (the default from SETTINGS › SHARING). */
export function stampLicense(p: Project, license: string): Project {
  return p.meta?.license ? p : { ...p, meta: { ...(p.meta ?? {}), license } as ProjectMeta };
}

/**
 * A song opened from someone's published event: it keeps the licence that event carried (none: all rights
 * reserved, as the schema reads it) and remembers whose it was, so its licence limits what can be published of it.
 */
export function stampOrigin(p: Project, origin: SongOrigin, absent: string): Project {
  return { ...p, meta: { ...(p.meta ?? {}), license: origin.license ?? absent, origin } as ProjectMeta };
}

/** The song stamped with when it was first made (kept if it has one). */
export function stampCreated(p: Project, at: number): Project {
  return p.meta?.created ? p : { ...p, meta: { ...(p.meta ?? {}), created: at } as ProjectMeta };
}
