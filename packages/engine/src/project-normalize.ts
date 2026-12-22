import { normalizeArrangement, type Arrangement } from './arrangement.ts';
import { normalizeAudio } from './audio.ts';
import { normalizeContext, type ProjectContext } from './context.ts';
import {
  channel_pan, channel_volume, project_defaults, send_levels, slot_mix, valid_editor, valid_sidechain,
} from './generated/project.js';
import { checkKeymap, normalizeKeymap } from './keymap.ts';
import { normalizeMeta } from './meta.ts';
import { dropOrphanAutomation, normalizeOutputs } from './project-links.ts';
import { checkProject, numeric, validFollow, validFrozen } from './project-validation.ts';
import {
  BUS_FX, SCENES, TRACK_COLORS, TRACK_FX, emptyReturns,
  type Bus, type Clip, type DeviceRef, type Note, type Project, type Scene, type Send, type Track,
} from './project.ts';
import { normalHpf, normalLpf, normalWidth, type StripSettings } from './strip.ts';
import { TICKS_PER_BAR } from './time.ts';

function normalizeRef(r: DeviceRef): DeviceRef {
  const params: Record<string, number> = {};
  if (r.params && typeof r.params === 'object') {
    for (const [k, v] of Object.entries(r.params)) if (Number.isFinite(v)) params[k] = v;
  }
  const { sidechain, keymap, mix: raw, ms, ...rest } = r;
  const mix = raw === undefined ? undefined : slot_mix(numeric(raw));
  return {
    ...rest,
    params,
    ...(mix !== undefined ? { mix } : {}),
    ...(ms === 'mid' || ms === 'side' ? { ms } : {}),
    ...(keymap && checkKeymap(keymap) === null && keymap.zones.length ? { keymap: normalizeKeymap(keymap) } : {}),
    ...(r.bypass !== undefined ? { bypass: r.bypass === true } : {}),
    ...(typeof sidechain === 'string' && valid_sidechain(sidechain.length) ? { sidechain } : {}),
  };
}

function normalizeNote(n: Note): Note {
  const fx = Array.isArray(n.fx) ? n.fx.filter(f => f && typeof f.id === 'string' && f.id.length > 0 && Number.isFinite(f.value)) : [];
  const { fx: _drop, ...rest } = n;
  return fx.length > 0 ? { ...rest, fx } : rest;
}

export function normalizeClip(c: Clip): Clip {
  const notes = c.notes.slice();
  for (let i = 0; i < notes.length; i++) {
    if (i in notes && notes[i]!.fx !== undefined) notes[i] = normalizeNote(notes[i]!);
  }
  return { ...c, notes, ...(c.audio ? { audio: normalizeAudio(c.audio) } : {}) };
}

/** A strip's tone and width, omitting settings that do nothing. */
export function stripFields(s: StripSettings): StripSettings {
  const hpf = normalHpf(s.hpf);
  const lpf = normalLpf(s.lpf);
  const width = normalWidth(s.width);
  return { ...(hpf !== undefined ? { hpf } : {}), ...(lpf !== undefined ? { lpf } : {}), ...(width !== undefined ? { width } : {}) };
}

function normalizeSends(sends: readonly (Send | null)[], count: number): (Send | null)[] {
  const raw = new Float64Array(Math.min(sends.length, count));
  for (let i = 0; i < raw.length; i++) {
    const send = sends[i];
    raw[i] = send && typeof send === 'object' ? numeric(send.db) : NaN;
  }
  return Array.from(send_levels(raw, count), (db, i) => Number.isNaN(db) ? null : {
    db, ...(sends[i]?.pre === true ? { pre: true } : {}),
  });
}

function normalizeChain(effects: readonly DeviceRef[] | undefined, limit: number): DeviceRef[] {
  return Array.isArray(effects) ? effects.slice(0, limit).map(normalizeRef) : [];
}

function fader(strip: Bus | Track, bus: boolean) {
  return {
    volume: channel_volume(strip.volume === null ? null : numeric(strip.volume), bus),
    pan: channel_pan(numeric(strip.pan)),
    mute: strip.mute === true,
    solo: strip.solo === true,
  };
}

function normalizeReturn(b: Bus | undefined, d: Bus): Bus {
  if (!b || typeof b !== 'object') return d;
  return {
    id: typeof b.id === 'string' && b.id ? b.id : d.id,
    name: typeof b.name === 'string' && b.name ? b.name.slice(0, 12) : d.name,
    color: typeof b.color === 'string' ? b.color : d.color,
    effects: normalizeChain(b.effects, BUS_FX),
    ...fader(b, true),
    ...stripFields(b),
  };
}

function normalizeScene(scene: Scene | undefined, index: number): Scene {
  const { follow, ...rest } = scene ?? {};
  return {
    ...rest,
    name: typeof scene?.name === 'string' ? scene.name : `${index + 1}`,
    ...(validFollow(follow) ? {
      follow: { bars: follow.bars, action: follow.action, ...(follow.chance !== undefined ? { chance: follow.chance } : {}) },
    } : {}),
  };
}

function normalizeTrack(t: Track, index: number, returns: number): Track {
  const { editor, editorLocked, sends, group, output, frozen, hpf: _h, lpf: _l, width: _w, ...rest } = t;
  const sendList = Array.isArray(sends) ? normalizeSends(sends, returns) : [];
  const isGroup = group === true;
  return {
    ...rest,
    name: typeof t.name === 'string' ? t.name : `${index + 1}`,
    color: typeof t.color === 'string' ? t.color : TRACK_COLORS[index % TRACK_COLORS.length]!,
    instrument: t.instrument && !isGroup ? normalizeRef(t.instrument) : null,
    effects: normalizeChain(t.effects, TRACK_FX),
    ...fader(t, false),
    slots: Array.from({ length: SCENES }, (_, j) => {
      const c = t.slots[j];
      return c && !isGroup ? normalizeClip(c) : null;
    }),
    ...(typeof editor === 'string' && valid_editor(editor) ? { editor } : {}),
    ...(editorLocked !== undefined ? { editorLocked: editorLocked === true } : {}),
    ...(sendList.length ? { sends: sendList } : {}),
    ...(isGroup ? { group: true as const } : {}),
    ...(typeof output === 'string' && output ? { output } : {}),
    ...stripFields(t),
    ...(!isGroup && validFrozen(frozen) ? {
      frozen: { sample: frozen.sample, frames: frozen.frames, ...(Number.isFinite(frozen.at) ? { at: frozen.at } : {}) },
    } : {}),
  };
}

function contextField(c: unknown): ProjectContext | undefined {
  return normalizeContext(c, v => {
    const r = checkProject(v);
    return typeof r === 'string' ? null : normalizeProject({ ...r, context: undefined });
  });
}

function arrangementField(p: Project): { arrangement?: Arrangement } {
  if (!p.arrangement) return {};
  const arrangement = normalizeArrangement(p.arrangement, p.tracks.length)!;
  return { arrangement: dropOrphanAutomation(arrangement, p) };
}

/** Run after checkProject. Spreads preserve field order and opaque module state. */
export function normalizeProject(p: Project): Project {
  const buses = Array.isArray(p.returns) ? p.returns : undefined;
  const defaults = project_defaults(numeric(p.swing), numeric(p.launchQuantum), numeric(p.masterVolume), buses?.length, TICKS_PER_BAR);
  const returnCount = defaults[3]!;
  return {
    ...p,
    name: typeof p.name === 'string' ? p.name : 'untitled',
    swing: defaults[0]!,
    launchQuantum: defaults[1]!,
    masterVolume: defaults[2]!,
    returns: emptyReturns(returnCount).map((d, i) => normalizeReturn(buses?.[i], d)),
    masterEffects: normalizeChain(p.masterEffects, BUS_FX),
    ...arrangementField(p),
    context: contextField(p.context),
    meta: normalizeMeta(p.meta),
    scenes: Array.from({ length: SCENES }, (_, i) => normalizeScene(p.scenes[i], i)),
    tracks: normalizeOutputs(p.tracks.map((t, i) => normalizeTrack(t, i, returnCount))),
  };
}
