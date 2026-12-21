/**
 * The / FIND list's data: commands named after the song (tracks, clips, scenes, markers) and the keys the list is
 * keyed by. Names are the musician's, so two clips called ROOT on one track are normal: a label is never a key.
 */
import type { Store } from '../state.svelte.ts';

export interface Command {
  label: string;
  group: string;
  keys?: string;
  live?: boolean;
  run: () => void;
  /** Stable identity when the label may repeat (a track index, a clip's slot). */
  id?: string;
}

type SongStore = Pick<Store, 'project' | 'arrangement' | 'track' | 'scene' | 'deviceSlot' | 'page' | 'seek' | 'launchScene'>;

/** Markers, tracks, clips and scenes of the open song, one command each, identified by position (names may repeat). */
export function songCommands(s: SongStore): Command[] {
  return [
    ...s.arrangement.markers.map((m) => ({ id: `marker:${m.tick}`, group: 'MARKER', label: `Go to marker ${m.name}`, run: () => s.seek(m.tick) })),
    ...s.project.tracks.map((t, i) => ({ id: `track:${i}`, group: 'TRACK', label: `Track ${t.name}`, run: () => { s.track = i; s.deviceSlot = 0; s.page = 0; } })),
    ...s.project.tracks.flatMap((t, i) => t.slots.flatMap((c, r) => (c ? [{ id: `clip:${i}:${r}`, group: 'CLIP', label: `Clip ${c.name} · ${t.name}`, run: () => { s.track = i; s.scene = r; } }] : []))),
    ...s.project.scenes.map((sc, r) => ({ id: `scene:${r}`, group: 'SCENE', label: `Launch scene ${sc.name}`, live: true, run: () => s.launchScene(r) })),
  ];
}

/** One unique key per command: its id, else group + label; a repeat gets its occurrence appended. */
export function keyed<C extends Command>(list: readonly C[]): { c: C; key: string }[] {
  const seen = new Map<string, number>();
  return list.map((c) => {
    const base = c.id ?? `${c.group}\u0000${c.label}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { c, key: n ? `${base}#${n}` : base };
  });
}
