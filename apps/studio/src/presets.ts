/**
 * Module presets: a bundled INIT (every parameter at its default), the module's factory presets (declared in its
 * `hello.presets`), plus the musician's own, kept in localStorage per module kind. Applying one is a single undo step. Also: the BROWSER search over
 * modules and presets, and preview (a short phrase played live, never written into the song).
 */
import type { ParamSpec, PresetSpec } from '@wubl/protocol';
import type { DeviceRef } from '@wubl/engine';
import type { Store } from './state.svelte.ts';

export type Params = Record<string, number>;
export interface Preset { readonly name: string; readonly params: Params; readonly user: boolean; readonly factory?: true; readonly note?: string }
/** A module's factory presets, as its hello declares them (none when it declares none or has not said hello). */
export type Factory = readonly PresetSpec[] | undefined;

const KEY = 'wubl.presets.';
export const INIT = 'INIT';
const storage = (): Storage | null => (typeof localStorage === 'undefined' ? null : localStorage);

/** A preset name as the musician sees it: trimmed, upper case, at most 16 characters. */
export const presetName = (s: string): string => s.trim().toUpperCase().replace(/\s+/g, ' ').slice(0, 16);

export function userPresets(kind: string): Record<string, Params> {
  try { return JSON.parse(storage()?.getItem(KEY + kind) ?? '{}') as Record<string, Params>; } catch { return {}; }
}
/** Module kinds that have user presets (for EVERYTHING OF MINE in the Publish window). */
export function presetKinds(): string[] {
  const s = storage();
  if (!s) return [];
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k?.startsWith(KEY) && Object.keys(userPresets(k.slice(KEY.length))).length) out.push(k.slice(KEY.length)); }
  return out;
}
function writeUser(kind: string, all: Record<string, Params>): void {
  const s = storage();
  if (!s) return;
  if (Object.keys(all).length) s.setItem(KEY + kind, JSON.stringify(all));
  else s.removeItem(KEY + kind);
}

/** Every parameter at its default. */
export const initParams = (specs: readonly ParamSpec[]): Params => Object.fromEntries(specs.map((p) => [p.id, p.default]));

/** INIT first, then the module's factory presets in its order, then the musician's by name (a factory name wins). */
export function listPresets(kind: string, specs: readonly ParamSpec[], factory: Factory): Preset[] {
  const mine = userPresets(kind);
  const fac: Preset[] = (factory ?? []).filter((p) => p.name !== INIT).map((p) => ({ name: p.name, params: { ...p.values }, user: false, factory: true, ...(p.note ? { note: p.note } : {}) }));
  const taken = new Set([INIT, ...fac.map((p) => p.name)]);
  return [{ name: INIT, params: initParams(specs), user: false }, ...fac, ...Object.keys(mine).filter((n) => !taken.has(n)).sort().map((name) => ({ name, params: mine[name]!, user: true }))];
}

/** The values a module actually has: stored params over the defaults. */
export const effective = (ref: DeviceRef, specs: readonly ParamSpec[]): Params => ({ ...initParams(specs), ...pick(ref.params, specs) });
const pick = (p: Readonly<Params>, specs: readonly ParamSpec[]): Params => Object.fromEntries(specs.filter((s) => typeof p[s.id] === 'number').map((s) => [s.id, p[s.id]!]));

/** The preset the module currently matches exactly, if any. A named preset wins over INIT when both match. */
export function currentPreset(ref: DeviceRef, specs: readonly ParamSpec[], factory: Factory): string | null {
  const now = effective(ref, specs);
  const matches = listPresets(ref.kind, specs, factory).filter((p) => specs.every((s) => Math.abs((p.params[s.id] ?? s.default) - now[s.id]!) < 1e-9));
  return (matches.find((p) => p.name !== INIT) ?? matches[0])?.name ?? null;
}

/** Save under `name` (overwrites). INIT and the module's factory presets cannot be overwritten. Returns the stored name or null. */
export function savePreset(kind: string, name: string, params: Params, factory: Factory): string | null {
  const n = presetName(name);
  if (!n || n === INIT || factory?.some((p) => p.name === n)) return null;
  writeUser(kind, { ...userPresets(kind), [n]: { ...params } });
  return n;
}

/** Every preset name of a kind but INIT, for search: factory first, then the musician's. */
export function presetNames(kind: string, factory: Factory): string[] {
  const fac = (factory ?? []).map((p) => p.name).filter((n) => n !== INIT);
  return [...fac, ...Object.keys(userPresets(kind)).filter((n) => !fac.includes(n))];
}

export function deletePreset(kind: string, name: string): boolean {
  const all = userPresets(kind);
  const n = presetName(name);
  if (!(n in all)) return false;
  const { [n]: _, ...rest } = all;
  writeUser(kind, rest);
  return true;
}

/**
 * The preset `dir` steps away from `current` (wrapping). With `specs`, presets that sound the same as the current one
 * are skipped: piano's CONCERT GRAND is its defaults, so INIT next to it would read back as CONCERT GRAND and ◀ would
 * never get past it.
 */
export function stepPreset(list: readonly Preset[], current: string | null, dir: 1 | -1, specs: readonly ParamSpec[] = []): Preset | undefined {
  if (!list.length) return undefined;
  const i = list.findIndex((p) => p.name === current);
  if (i < 0) return list[dir > 0 ? 0 : list.length - 1];
  const same = (a: Preset, b: Preset) => specs.length > 0 && specs.every((s) => Math.abs((a.params[s.id] ?? s.default) - (b.params[s.id] ?? s.default)) < 1e-9);
  for (let k = 1; k < list.length; k++) {
    const p = list[(i + dir * k + list.length * k) % list.length]!;
    if (!same(p, list[i]!)) return p;
  }
  return list[(i + dir + list.length) % list.length];
}

/** Set every parameter of one module instance: one undo step, and the module hears each value. */
export function applyPreset(store: Store, ref: DeviceRef, specs: readonly ParamSpec[], preset: Preset): void {
  const params = { ...initParams(specs), ...pick(preset.params, specs) };
  store.edit((p) => ({
    ...p,
    tracks: p.tracks.map((t) => {
      const upd = (d: DeviceRef | null) => (d && d.id === ref.id ? { ...d, params } : d);
      return { ...t, instrument: upd(t.instrument), effects: t.effects.map((e) => upd(e)!) };
    }),
  }), { label: `preset ${preset.name}` });
  for (const [k, v] of Object.entries(params)) store.studio.scheduler.param(ref.id, k, v);
}

// ---------------------------------------------------------------- search

export interface Hit { readonly kind: string; readonly title: string; readonly role: 'instrument' | 'effect'; readonly preset?: string }

/** Modules and presets whose names contain every word of `query`. Modules first. */
export function search(query: string, modules: readonly { kind: string; title: string; role: 'instrument' | 'effect' }[], presetsOf: (kind: string) => readonly string[]): Hit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hit = (s: string) => words.every((w) => s.toLowerCase().includes(w));
  const mods: Hit[] = [], pres: Hit[] = [];
  for (const m of modules) {
    if (hit(`${m.title} ${m.kind} ${m.role}`)) mods.push(m);
    for (const p of presetsOf(m.kind)) if (p !== INIT && hit(`${m.title} ${p}`)) pres.push({ ...m, preset: p });
  }
  return [...mods, ...pres];
}

// ---------------------------------------------------------------- preview

/** A short phrase: root, fifth, octave, then a chord. Voice modules (drums) get their first voices. */
const PHRASE: readonly (readonly number[])[] = [[60], [67], [72], [60, 64, 67]];
const DRUM_PHRASE: readonly (readonly number[])[] = [[36], [38], [36, 42], [38, 42]];
let previewing: number | undefined;

/**
 * Preview a module (and optionally one of its presets) without touching the song: the phrase is played as
 * live notes on a track that already has that module (the selected one first), and preset values are sent
 * to the module only for the phrase, then put back. Nothing goes into the project or the undo history.
 * Returns the track (0-based) used, or null when no track has the module.
 */
export function preview(store: Store, kind: string, preset?: string): number | null {
  if (store.renderBlocks()) return null;
  const tracks = store.project.tracks;
  const order = [store.track, ...tracks.map((_, i) => i).filter((i) => i !== store.track)];
  let track = -1, ref: DeviceRef | null = null;
  for (const i of order) {
    const t = tracks[i]!;
    const d = [t.instrument, ...t.effects].find((x) => x?.kind === kind) ?? null;
    if (d && t.instrument) { track = i; ref = d; break; }
  }
  if (!ref || track < 0) return null;
  const sched = store.studio.scheduler;
  const hello = store.hello(ref);
  const specs = hello?.params ?? [];
  const restore = effective(ref, specs);
  const p = preset ? listPresets(kind, specs, hello?.presets).find((x) => x.name === presetName(preset)) : undefined;
  if (p) for (const [k, v] of Object.entries({ ...initParams(specs), ...pick(p.params, specs) })) sched.param(ref.id, k, v);
  void store.studio.resume();
  const phrase = store.hello(tracks[track]!.instrument)?.voices?.length ? DRUM_PHRASE : PHRASE;
  const step = 220;
  phrase.forEach((notes, i) => {
    window.setTimeout(() => { if (!store.liveRender) for (const n of notes) sched.live(track, { kind: 'on', note: n, vel: 0.8 }); }, i * step);
    window.setTimeout(() => { if (!store.liveRender) for (const n of notes) sched.live(track, { kind: 'off', note: n }); }, i * step + (i === phrase.length - 1 ? step * 2 : step - 30));
  });
  previewing = window.setTimeout(() => {
    if (!p) return;
    // Put back what the song says, unless the module changed meanwhile.
    const now = tracks[track]?.instrument?.id === ref.id || tracks[track]?.effects.some((e) => e.id === ref.id) ? store.project.tracks.flatMap((t) => [t.instrument, ...t.effects]).find((d) => d?.id === ref.id) : null;
    for (const [k, v] of Object.entries(now ? effective(now, specs) : restore)) sched.param(ref.id, k, v);
  }, phrase.length * step + step * 2 + 50);
  return track;
}
