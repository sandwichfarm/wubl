/**
 * Tracks, groups, returns and freeze for the agent tools. Tracks count from 1 (groups are tracks too and count
 * toward the MAX_TRACKS); returns are "A".."H"; a track's output is a group's track number or "master". Strip
 * automation (volume, pan and sends on a track's or return's mixer strip) is resolved here for the automation tool.
 */
import { findModule, isReturn, isTrackChain, MAX_RETURNS, MAX_TRACKS, mixDevice, mixStrip, RETURN_A, RETURN_NAMES, returnsOf, sendParam, TICKS_PER_BAR, type DeviceRef, type Project } from '@wubl/engine';
import type { Store } from '../state.svelte.ts';
import { checkedFreezes } from './dry-run.ts';
import { intIn, numIn, obj, oneOf, opt, str, ToolError, track0, trackCount, type AgentTool } from './args.ts';
import { chain0, chainLabel } from './routing.ts';

/** Where a track's strip goes, as the tools name it: a group's track number or "master". */
export function outputLabel(p: Project, i: number): number | 'master' {
  const t = p.tracks[i];
  const j = t?.output ? p.tracks.findIndex((g) => g.id === t.output && g.group) : -1;
  return j < 0 || j === i ? 'master' : j + 1;
}

/** A short line per track: what the structure actions answer with. */
export function tracksBrief(p: Project) {
  return p.tracks.map((t, i) => ({
    track: i + 1, name: t.name, ...(t.group ? { group: true } : {}), output: outputLabel(p, i), ...(t.frozen ? { frozen: true } : {}),
  }));
}

/** The structure actions of the track tool. */
export const STRUCTURE_ACTIONS = ['add', 'add_group', 'delete', 'group', 'ungroup', 'output', 'freeze', 'unfreeze', 'flatten'] as const;
export type StructureAction = (typeof STRUCTURE_ACTIONS)[number];

type StructureStore = Pick<Store, 'project' | 'status' | 'addTrack' | 'deleteTrack' | 'groupTracks' | 'ungroup' | 'setOutput' | 'outputChoices' | 'freeze' | 'freezeBlocker' | 'unfreeze' | 'flatten'>;

const why = (store: { status: string }, fallback: string) => store.status || fallback;

/** Run one structure action of the track tool. */
export async function trackStructure(store: StructureStore, act: StructureAction, a: Record<string, unknown>) {
  const p = () => store.project;
  const checked = checkedFreezes(store);
  switch (act) {
    case 'add':
    case 'add_group': {
      if (p().tracks.length >= MAX_TRACKS) throw new ToolError(`the session already has ${MAX_TRACKS} tracks (groups count): delete one first`);
      const at = opt(a.at, (v) => intIn(v, 1, p().tracks.length + 1, 'at') - 1);
      const name = opt(a.name, (v) => str(v, 'name', 12).trim());
      const i = store.addTrack({ group: act === 'add_group', ...(at !== undefined ? { at } : {}), ...(name ? { name } : {}) });
      if (i === null) throw new ToolError(`could not add a ${act === 'add_group' ? 'group' : 'track'}: ${why(store, 'refused')}`);
      return { ok: true, track: i + 1, tracks: tracksBrief(p()) };
    }
    case 'delete': {
      const i = track0(a.track);
      if (p().tracks.length <= 1) throw new ToolError('the last track can\'t be deleted');
      if (!store.deleteTrack(i)) throw new ToolError(`could not delete track ${i + 1}: ${why(store, 'refused')}`);
      return { ok: true, tracks: tracksBrief(p()) };
    }
    case 'group': {
      if (!Array.isArray(a.tracks) || !a.tracks.length) throw new ToolError('tracks must be a list of track numbers to put in the new group');
      const idx = [...new Set(a.tracks.map((v: unknown, k: number) => intIn(v, 1, trackCount(), `tracks[${k}]`) - 1))];
      if (p().tracks.length >= MAX_TRACKS) throw new ToolError(`the session already has ${MAX_TRACKS} tracks (a group is one): delete one first`);
      const name = opt(a.name, (v) => str(v, 'name', 12).trim());
      const g = store.groupTracks(idx, name);
      if (g === null || g < 0) throw new ToolError(`could not group tracks ${idx.map((i) => i + 1).join(', ')}: ${why(store, 'refused')}`);
      return { ok: true, group: g + 1, tracks: tracksBrief(p()) };
    }
    case 'ungroup': {
      const g = track0(a.track);
      if (!p().tracks[g]!.group) throw new ToolError(`track ${g + 1} is not a group`);
      if (!store.ungroup(g)) throw new ToolError(`could not ungroup track ${g + 1}: ${why(store, 'refused')}`);
      return { ok: true, tracks: tracksBrief(p()) };
    }
    case 'output': {
      const i = track0(a.track);
      const choices = store.outputChoices(i);
      const list = ['"master"', ...choices.map((c) => `${c.index + 1} (${c.name})`)].join(', ');
      const o = a.output;
      if (typeof o === 'string' && /^master$/i.test(o.trim())) {
        if (!store.setOutput(i, null) && outputLabel(p(), i) !== 'master') throw new ToolError(`could not send track ${i + 1} to the master: ${why(store, 'refused')}`);
      } else {
        const g = typeof o === 'number' ? o - 1 : typeof o === 'string' && /^\d+$/.test(o.trim()) ? Number(o) - 1 : -1;
        const c = choices.find((x) => x.index === g);
        if (!c) throw new ToolError(`output must be one of ${list}${p().tracks[g]?.group ? ` (track ${g + 1} can't take track ${i + 1}: a group can't go into itself or a group inside it)` : ''}`);
        if (!store.setOutput(i, c.id) && outputLabel(p(), i) !== g + 1) throw new ToolError(`could not route track ${i + 1} into ${c.name}: ${why(store, 'refused')}`);
      }
      return { ok: true, track: i + 1, output: outputLabel(p(), i), tracks: tracksBrief(p()) };
    }
    case 'freeze': {
      const i = track0(a.track);
      if (checked) {
        // Checked, not rendered: a freeze renders through every module and unloads the track's, none of which a dry run could undo.
        const blocked = store.freezeBlocker(i);
        if (blocked) throw new ToolError(`could not freeze track ${i + 1}: ${blocked}`);
        checked.add(p().tracks[i]!.id);
        return { ok: true, track: i + 1, frozen: true, checked_only: true, note: 'dry run: checked, not rendered' };
      }
      const r = await store.freeze(i);
      // A render failure answers with its diagnostic (which module, which stage, how far it got, whether the live
      // engine is whole again), not just a sentence.
      if (!r.ok && r.diagnostic) return { ...r.diagnostic, message: `could not freeze track ${i + 1}: ${r.reason}` };
      if (!r.ok) throw new ToolError(`could not freeze track ${i + 1}: ${r.reason}`);
      return { ok: true, track: i + 1, frozen: true, frames: r.frames, rendered_tracks: r.rendered_tracks, ...(r.attempts > 1 ? { attempts: r.attempts } : {}) };
    }
    case 'unfreeze': {
      const i = track0(a.track);
      if (!store.unfreeze(i)) throw new ToolError(`track ${i + 1} is not frozen`);
      return { ok: true, track: i + 1, frozen: false };
    }
    case 'flatten': {
      const i = track0(a.track);
      if (!p().tracks[i]!.frozen && !checked?.has(p().tracks[i]!.id)) throw new ToolError(`track ${i + 1} is not frozen: freeze it first, then flatten`);
      if (checked) return { ok: true, track: i + 1, frozen: false, checked_only: true, note: 'dry run: checked, not rendered' };
      const r = await store.flatten(i);
      if (!r.ok) throw new ToolError(`could not flatten track ${i + 1}: ${r.reason}`);
      const t = p().tracks[r.track]!;
      const clip = t.slots[r.slot];
      return { ok: true, track: r.track + 1, frozen: false, instrument: t.instrument?.kind ?? null, clip: { slot: r.slot + 1, name: clip?.name, bars: clip ? clip.lengthTicks / TICKS_PER_BAR : 0, audio: true }, note: 'it plays from song start: start playback at or before bar 1 to hear it' };
    }
  }
}

// ---------------------------------------------------------------- effect slot blend and mid/side

const MODES = ['stereo', 'mid', 'side'] as const;

/** module blend: an effect slot's dry/wet `mix` (0..1) and/or `mode` (stereo, mid, side). */
export function slotBlend(store: Pick<Store, 'project' | 'status' | 'setSlot'>, ref: DeviceRef, chain: number, a: Record<string, unknown>) {
  if (chain === 0) throw new ToolError('an instrument has no input to blend: blend is for effects (chain 1–8)');
  const mix = opt(a.mix, (v) => numIn(v, 0, 1, 'mix'));
  const mode = opt(a.mode, (v) => oneOf(v, MODES, 'mode'));
  if (mix === undefined && mode === undefined) throw new ToolError('blend takes mix (0 dry .. 1 wet) and/or mode ("stereo", "mid" or "side")');
  if (!store.setSlot(ref.id, { ...(mix !== undefined ? { mix } : {}), ...(mode !== undefined ? { ms: mode === 'stereo' ? null : mode } : {}) })) {
    throw new ToolError(`could not change the slot: ${why(store, 'refused (is its track frozen?)')}`);
  }
  const now = findModule(store.project, ref.id)?.ref ?? ref;
  return { ok: true, chain, mix: now.mix ?? 1, mode: now.ms ?? 'stereo' };
}

// ---------------------------------------------------------------- strip automation

/** A strip lane's param as the tools name it: volume, pan or send:<letter>. */
export const STRIP_PARAMS = 'volume (dB, -70..6), pan (-1..1) or send:A.."send:H" (dB, -70..6)';

export interface StripLane {
  /** The chain index of the strip: a track 0.., or a return RETURN_A... */
  readonly chain: number;
  readonly device: string;
  readonly param: string;
  readonly name: string;
  readonly min: number;
  readonly max: number;
}

/** Resolve (track or return, strip param) → the lane's device, stored param and range. */
export function stripLane(p: Project, track: unknown, param: unknown): StripLane {
  const i = chain0(track, 'track', false);
  const id = isReturn(i) ? returnsOf(p)[i - RETURN_A]!.id : p.tracks[i]!.id;
  const device = mixDevice(id);
  if (typeof param !== 'string') throw new ToolError(`param must be ${STRIP_PARAMS}`);
  const s = param.trim().toLowerCase();
  if (s === 'volume') return { chain: i, device, param: 'volume', name: 'volume (dB)', min: -70, max: 6 };
  if (s === 'pan') return { chain: i, device, param: 'pan', name: 'pan', min: -1, max: 1 };
  const m = /^send:([a-h])$/.exec(s);
  if (m) {
    if (!isTrackChain(i)) throw new ToolError('a return has no sends: its lanes are volume and pan');
    const r = RETURN_NAMES.indexOf(m[1]!.toUpperCase() as (typeof RETURN_NAMES)[number]);
    const rets = returnsOf(p);
    if (r >= rets.length) throw new ToolError(`there is no return ${m[1]!.toUpperCase()}: the returns are ${rets.map((b) => b.name).join(', ')}`);
    return { chain: i, device, param: sendParam(rets[r]!.id), name: `send ${rets[r]!.name} (dB)`, min: -70, max: 6 };
  }
  throw new ToolError(`param must be ${STRIP_PARAMS} on a mix lane`);
}

/** A strip lane (device, stored param) as the tools name it, or null when the device is not a strip. */
export function stripOut(p: Project, device: string, param: string): { track: number | string; param: string; name: string; min: number; max: number } | null {
  const id = mixStrip(device);
  if (id === null) return null;
  const rets = returnsOf(p);
  const ti = p.tracks.findIndex((t) => t.id === id);
  const ri = rets.findIndex((b) => b.id === id);
  if (ti < 0 && ri < 0) return null;
  const track = ti >= 0 ? ti + 1 : chainLabel(RETURN_A + ri);
  if (param === 'volume') return { track, param, name: 'volume (dB)', min: -70, max: 6 };
  if (param === 'pan') return { track, param, name: 'pan', min: -1, max: 1 };
  const b = param.startsWith('send:') ? rets.find((x) => x.id === param.slice(5)) : undefined;
  return b ? { track, param: `send:${b.name}`, name: `send ${b.name} (dB)`, min: -70, max: 6 } : null;
}

/** The strip params a track (or return) can automate, for automation list. */
export function stripParams(p: Project, i: number) {
  return [
    { chain: 'mix', param: 'volume', name: 'volume (dB)', min: -70, max: 6 },
    { chain: 'mix', param: 'pan', name: 'pan', min: -1, max: 1 },
    ...(isTrackChain(i) ? returnsOf(p).map((b) => ({ chain: 'mix', param: `send:${b.name}`, name: `send ${b.name} (dB)`, min: -70, max: 6 })) : []),
  ];
}

// ---------------------------------------------------------------- returns

const RETURN_ACTIONS = ['list', 'add', 'remove'] as const;

type ReturnStore = Pick<Store, 'project' | 'status' | 'addReturn' | 'removeReturn'>;

function returnsList(p: Project) {
  return returnsOf(p).map((b) => ({ track: b.name, name: `RETURN ${b.name}`, effects: b.effects.length }));
}

export const RETURN_TOOLS: readonly AgentTool[] = [
  {
    name: 'returns',
    description: `Return buses (MIX view): up to ${MAX_RETURNS}, named "A".."${RETURN_NAMES[MAX_RETURNS - 1]}" in order. list; add (a new empty return at the end); remove (return: a letter; its effects, the sends into it and its automation go, and later returns move up a letter). Send to a return with set_track sends; put effects on it with add_module track "A..H"; its fader is set_track track "A..H". At least one return stays.`,
    inputSchema: obj({ action: { type: 'string', enum: RETURN_ACTIONS }, return: { type: 'string', enum: [...RETURN_NAMES] } }, ['action']),
    run(store: ReturnStore, a) {
      const act = oneOf(a.action, RETURN_ACTIONS, 'action');
      if (act === 'add') {
        if (returnsOf(store.project).length >= MAX_RETURNS) throw new ToolError(`the session already has ${MAX_RETURNS} returns`);
        const r = store.addReturn();
        if (r === null) throw new ToolError(`could not add a return: ${why(store, 'refused')}`);
        return { ok: true, added: RETURN_NAMES[r], returns: returnsList(store.project) };
      }
      if (act === 'remove') {
        const i = chain0(a.return, 'return', false);
        if (!isReturn(i)) throw new ToolError('return must be a letter "A".."H"');
        if (returnsOf(store.project).length <= 1) throw new ToolError('the last return can\'t be removed');
        if (!store.removeReturn(i - RETURN_A)) throw new ToolError(`could not remove return ${RETURN_NAMES[i - RETURN_A]}: ${why(store, 'refused')}`);
        return { ok: true, returns: returnsList(store.project) };
      }
      return { returns: returnsList(store.project) };
    },
  },
];
