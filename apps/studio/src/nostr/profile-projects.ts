/**
 * PROFILE's PROJECTS: someone else's are their published songs. Yours are every project kept here, with its publish
 * state, then the songs you published that are not on this computer. A project and its song are the same row when
 * the ledger says that project published that song.
 */
import type { ProjectInfo } from '../projects.ts';
import { duration } from '../project-info.ts';
import type { ItemState } from './states.ts';
import type { SongView } from './person-read.ts';

export interface ProjectRow {
  id: string;
  title: string;
  sub: string;
  /** Publish state for your own rows; null on someone else's. */
  state: ItemState | null;
  bpm?: string;
  musicalKey?: string;
  /** Milliseconds. */
  when: number;
  local?: ProjectInfo;
  song?: SongView;
}
/** What the ledger knows about a project: its state, and the address of the song it last published. */
export type Published = (projectId: string) => { state: ItemState; coordinate?: string };

const songRow = (s: SongView, state: ItemState | null): ProjectRow => ({
  id: s.key, title: s.title, sub: [s.license, state ? 'not on this computer' : ''].filter(Boolean).join(' · ') || 'song',
  state, bpm: s.bpm, musicalKey: s.musicalKey, when: s.createdAt * 1000, song: s,
});

export function projectRows(own: boolean, songs: readonly SongView[], local: readonly ProjectInfo[], published: Published): ProjectRow[] {
  if (!own) return songs.map((s) => songRow(s, null));
  const byKey = new Map(songs.map((s) => [s.key, s]));
  const rows = local.map((p): ProjectRow => {
    const { state, coordinate } = published(p.id), song = coordinate ? byKey.get(coordinate) : undefined;
    if (song) byKey.delete(song.key);
    const f = p.facts;
    return { id: p.id, title: p.name, sub: f ? `${f.tracks} track${f.tracks === 1 ? '' : 's'} · ${duration(f.seconds)}` : 'project', state,
      bpm: f ? String(Math.round(f.bpm)) : song?.bpm, musicalKey: f?.key ?? song?.musicalKey, when: p.updated, local: p, ...(song ? { song } : {}) };
  });
  return [...rows, ...[...byKey.values()].map((s) => songRow(s, 'published'))];
}
