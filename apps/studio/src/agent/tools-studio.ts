/**
 * The rest of the studio for agents: everything a person can do with the mouse and keys, so an agent can too.
 * docs/parity.md (checked by apps/studio/test/parity.test.ts) maps every human action to the tool that does it.
 */
import { healthOut } from './tools-health.ts';
import { RENDER_REASON } from '../live-render.ts';
import { armInput } from './live-tools.ts';
import { chainCapacity, clipBars, isTrackChain, emptyProject, LIVE, PPQ, projectFileJson, regionEnd, SCENES, TICKS_PER_BAR, TRACK_COLORS, MAX_CLIP_BARS, MAX_TRACKS, type Region } from '@wubl/engine';
import { validTorusPattern } from '@wubl/device-torus/performance';
import { demoProject } from '../demo.ts';
import { downloadBlob } from '../persist.ts';
import { openedNote, openId, openSongFile, songFile, startProject, type OpenedNote } from '../library.ts';
import { starterProject } from '../starter.ts';
import { BUILTIN_PRESETS, LAUNCH_QUANTA, PRESETS, type BottomView, type CentreView, type RightView, type Store } from '../state.svelte.ts';
import { clipAudio, trackBounce } from './tools-audio.ts';
import { base64Length, fetchBytes, fromBase64, MAX_BASE64, toBase64 } from './bytes.ts';
import { CHAIN_ARG, chain0, chainLabel, chainWords, moduleIn } from './routing.ts';
import { slotBlend, STRUCTURE_ACTIONS, trackStructure, type StructureAction } from './tools-structure.ts';
import { MAX_CHAIN, barTicks, barSpan, spanTicks, beats, bool, intIn, numIn, obj, oneOf, opt, slot0, str, toBar, ToolError, track0, type AgentTool } from './args.ts';

const T = { type: 'integer', minimum: 1, maximum: MAX_TRACKS };
const S = { type: 'integer', minimum: 1, maximum: SCENES };
const CHAIN = { type: 'integer', minimum: 0, maximum: MAX_CHAIN };
const enumOf = (xs: readonly string[]) => ({ type: 'string', enum: xs });

function clipAt(store: Store, track: number, slot: number) {
  const c = store.project.tracks[track]!.slots[slot];
  if (!c) throw new ToolError(`track ${track + 1} slot ${slot + 1} is empty`);
  return c;
}
function regionAt(store: Store, track: number, id: unknown): Region {
  const rid = str(id, 'region', 80);
  const r = store.arrangement.lanes[track]?.find((x) => x.id === rid);
  if (!r) throw new ToolError(`no region "${rid}" on track ${track + 1}: call get_timeline`);
  return r;
}
const regionOut = (r: Region) => ({ region: r.id, ...(r.clip ? { clip: r.clip.name, independent: true } : { slot: r.slot + 1 }), start_bar: toBar(r.startTick), length_bars: barSpan(r.startTick, r.lengthTicks), offset_beats: beats(r.offsetTicks), end_bar: toBar(regionEnd(r)) });
const fileName = (store: Store) => store.project.name.replace(/\W+/g, '-') || 'wubl';

const CLIP_ACTIONS = ['create', 'delete', 'duplicate', 'rename', 'length', 'copy', 'cut', 'paste', 'move', 'launch', 'stop', 'quantise', 'legato', 'transpose', 'audio'] as const;
const SCENE_ACTIONS = ['launch', 'rename', 'duplicate', 'insert', 'delete', 'move', 'place'] as const;
const TRACK_ACTIONS = ['rename', 'color', 'editor', 'duplicate', 'move', 'clear', 'stop', 'back_to_timeline', 'bounce', ...STRUCTURE_ACTIONS] as const;
const MODULE_ACTIONS = ['move', 'duplicate', 'bypass', 'reload', 'copy_settings', 'paste_settings', 'reset_param', 'sidechain', 'arm_live', 'disarm_live', 'open_window', 'close_window', 'move_window', 'show_in_card', 'blend'] as const;
const TIMELINE_ACTIONS = ['place_clip', 'place_scene', 'move_region', 'trim_region', 'duplicate_region', 'delete_region', 'split_region', 'make_unique', 'copy_region', 'cut_region', 'paste_region', 'loop', 'loop_region', 'add_marker', 'remove_marker', 'cue', 'seek', 'back_to_timeline'] as const;
const PROJECT_ACTIONS = ['new', 'demo', 'starter', 'open', 'save', 'export_audio'] as const;
const CENTRE: readonly CentreView[] = ['groove', 'timeline', 'mix', 'tracker', 'record'];
const BOTTOM: readonly BottomView[] = ['roll', 'steps', 'tracker', 'chain', 'surface', 'deck', 'wave'];
const RIGHT: readonly RightView[] = ['params', 'inspect', 'surface', 'agent', 'ears', 'brief', 'samples'];

export const STUDIO_TOOLS: readonly AgentTool[] = [
  {
    name: 'history',
    description: 'The undo history. `list` names every step (oldest first, who made it: you or agent, and which are redo-able); `undo` / `redo` move one step; `goto` jumps to `step` steps applied (0 = before the first). Your edits in a call share one step unless the musician edits between them.',
    inputSchema: obj({ action: enumOf(['list', 'undo', 'redo', 'goto']), step: { type: 'integer', minimum: 0 } }, ['action']),
    run(store, a) {
      const act = oneOf(a.action, ['list', 'undo', 'redo', 'goto'] as const, 'action');
      if (act === 'undo') store.undo();
      else if (act === 'redo') store.redo();
      else if (act === 'goto') store.goto(intIn(a.step, 0, 10_000, 'step'));
      const now = Date.now();
      return {
        applied: store.undoCount, redoable: store.redoCount,
        steps: store.history.map((r) => ({ step: r.index + 1, label: r.label, by: r.actor, state: r.state, seconds_ago: Math.round((now - r.at) / 1000) })),
      };
    },
  },
  {
    name: 'select',
    description: 'Select what the editors and panes follow, as a click does: a track, a clip slot (scene row), a chain module (0 instrument, 1–8 effects) and a param page. track "A".."H" / "master" selects a return or the master chain (as clicking its strip in MIX does; chain 1–8).',
    inputSchema: obj({ track: CHAIN_ARG, slot: S, chain: CHAIN, page: { type: 'integer', minimum: 1 } }),
    run(store, a) {
      const chain = opt(a.track, chain0);
      const mod = opt(a.chain, (v) => intIn(v, 0, MAX_CHAIN, 'chain'));
      if (chain !== undefined && !isTrackChain(chain)) {
        if (mod === 0) throw new ToolError(`${chainWords(chain)} takes effects only: chain 1–${MAX_CHAIN}`);
        store.selectBus(chain, mod ?? 1);
        if (a.slot !== undefined || a.page !== undefined) store.select({ scene: opt(a.slot, slot0), page: opt(a.page, (v) => intIn(v, 1, 64, 'page') - 1) });
      } else {
        if (chain !== undefined) store.selectBus(null);
        store.select({ track: chain, scene: opt(a.slot, slot0), module: mod, page: opt(a.page, (v) => intIn(v, 1, 64, 'page') - 1) });
      }
      return { track: chainLabel(store.chain), slot: store.scene + 1, chain: store.deviceSlot, page: store.page + 1 };
    },
  },
  {
    name: 'clip',
    description: 'Work on the clip in a track\'s slot: create (bars), delete, duplicate (into the next free slot), rename, length (bars), copy / cut / paste (paste goes into track+slot), move (to_track, to_slot; copy: true keeps the original; a move swaps), launch, stop (the track), quantise (grid 4, 8, 16 or 32 = 1/N notes, default 16; triplet: true for the triplet grid; strength 1–100 %, default 100; ends keep (default) or snap), legato, transpose (semitones), audio (an audio clip: sample puts a stored sample (sample list) in the slot, which may be empty; start_seconds and length_seconds set the region of the source (start_seconds alone moves the region and keeps its length; pass both to trim the head; snap: true aligns edited edges to nearby zero crossings); gain_db −70..24; reverse; bpm: the source tempo; warp: stretch to the song tempo (sample stretch renders it now)).',
    inputSchema: obj({ action: enumOf(CLIP_ACTIONS), track: T, slot: S, to_track: T, to_slot: S, copy: { type: 'boolean' }, name: { type: 'string', maxLength: 24 }, bars: { type: 'integer', minimum: 1, maximum: MAX_CLIP_BARS }, semitones: { type: 'integer', minimum: -48, maximum: 48 }, grid: { type: 'integer', enum: [4, 8, 16, 32] }, triplet: { type: 'boolean' }, strength: { type: 'integer', minimum: 1, maximum: 100 }, ends: { type: 'string', enum: ['keep', 'snap'] }, sample: { type: 'string' }, start_seconds: { type: 'number', minimum: 0 }, length_seconds: { type: 'number', exclusiveMinimum: 0 }, snap: { type: 'boolean' }, gain_db: { type: 'number', minimum: -70, maximum: 24 }, reverse: { type: 'boolean' }, bpm: { type: 'number', minimum: 20, maximum: 999 }, warp: { type: 'boolean' } }, ['action', 'track', 'slot']),
    run(store, a) {
      const act = oneOf(a.action, CLIP_ACTIONS, 'action');
      const track = track0(a.track), slot = slot0(a.slot);
      if (act === 'audio') return clipAudio(store, track, slot, a);
      if (act !== 'create' && act !== 'paste') clipAt(store, track, slot);
      store.select({ track, scene: slot });
      switch (act) {
        case 'create': if (store.project.tracks[track]!.slots[slot]) throw new ToolError('that slot already has a clip'); store.createClip(track, slot, opt(a.bars, (v) => intIn(v, 1, MAX_CLIP_BARS, 'bars')) ?? 1); break;
        case 'delete': store.deleteClip(track, slot); break;
        case 'duplicate': store.duplicateClip(track, slot); break;
        case 'rename': store.renameClip(str(a.name, 'name', 24)); break;
        case 'length': store.setClipBarsAt(track, slot, intIn(a.bars, 1, MAX_CLIP_BARS, 'bars')); break;
        case 'copy': store.copyClip(); break;
        case 'cut': store.cutClip(); break;
        case 'paste': if (!store.clipboard) throw new ToolError('nothing copied: copy a clip first'); store.pasteClip(); break;
        case 'move': store.dropClip({ track, slot }, { track: track0(a.to_track), slot: slot0(a.to_slot) }, opt(a.copy, (v) => bool(v, 'copy')) ?? false); break;
        case 'launch': void store.studio.resume(); store.studio.scheduler.launch(track, slot); break;
        case 'stop': store.stopTrack(track); break;
        case 'quantise': store.quantise(TICKS_PER_BAR / Number(opt(a.grid, (v) => oneOf(String(v), ['4', '8', '16', '32'], 'grid')) ?? 16), { triplet: opt(a.triplet, (v) => bool(v, 'triplet')), strength: (opt(a.strength, (v) => intIn(v, 1, 100, 'strength')) ?? 100) / 100, ends: opt(a.ends, (v) => oneOf(v, ['keep', 'snap'], 'ends')) }); break;
        case 'legato': store.legato(); break;
        case 'transpose': store.transpose(intIn(a.semitones, -48, 48, 'semitones')); break;
      }
      const c = store.project.tracks[store.track]!.slots[store.scene];
      return { ok: true, track: store.track + 1, slot: store.scene + 1, clip: c ? { name: c.name, bars: clipBars(c), notes: c.notes.length } : null, status: store.status || undefined };
    },
  },
  {
    name: 'write_torus',
    description: 'Write a Torus clip\'s pattern (the gestures a Torus instrument replays), as read_clip returns it in `torus`. Pass null to clear it.',
    inputSchema: obj({ track: T, slot: S, pattern: { type: ['object', 'null'] } }, ['track', 'slot', 'pattern']),
    run(store, a) {
      const track = track0(a.track), slot = slot0(a.slot);
      const c = clipAt(store, track, slot);
      if (a.pattern !== null && !validTorusPattern(a.pattern, c.lengthTicks)) throw new ToolError('not a valid Torus pattern for this clip (events must sit inside the clip)');
      const { torus: _, ...rest } = c;
      store.setClip(track, slot, a.pattern === null ? rest : { ...rest, torus: a.pattern as typeof c.torus & object });
      return { ok: true };
    },
  },
  {
    name: 'scene',
    description: 'Work on a scene row: launch, rename, duplicate, insert (an empty row below), delete, move (to; copy: true for a copy), place (on the timeline at `bar`, for `bars`; default its longest clip).',
    inputSchema: obj({ action: enumOf(SCENE_ACTIONS), scene: S, name: { type: 'string', maxLength: 12 }, to: S, copy: { type: 'boolean' }, bar: { type: 'number', minimum: 1 }, bars: { type: 'integer', minimum: 1, maximum: 64 } }, ['action', 'scene']),
    run(store, a) {
      const act = oneOf(a.action, SCENE_ACTIONS, 'action');
      const r = intIn(a.scene, 1, SCENES, 'scene') - 1;
      switch (act) {
        case 'launch': store.launchScene(r); break;
        case 'rename': store.renameScene(r, str(a.name, 'name', 12)); break;
        case 'duplicate': store.duplicateScene(r); break;
        case 'insert': store.insertScene(r); break;
        case 'delete': store.deleteScene(r); break;
        case 'move': store.dropScene(r, intIn(a.to, 1, SCENES, 'to') - 1, opt(a.copy, (v) => bool(v, 'copy')) ?? false); break;
        case 'place': if (!store.placeScene(r, opt(a.bar, barTicks) ?? store.cue, opt(a.bars, (v) => intIn(v, 1, 64, 'bars')))) throw new ToolError(`scene ${r + 1} has no clips`); break;
      }
      return { ok: true, scenes: store.project.scenes.map((s, i) => `${i + 1} ${s.name}`), status: store.status || undefined };
    },
  },
  {
    name: 'track',
    description: `Work on a track: rename, color (1–8 or #rrggbb), editor (auto, roll, steps, tracker; lock: true keeps it), duplicate, move (to; copy: true for a copy), clear (everything on it), stop (its clip), back_to_timeline (hand it back from GROOVE), bounce (render to a new audio clip with the export renderer: what clip (track + slot), scene (the row \`scene\`, default the selected one) or loop (the timeline loop brace); for scene and loop only \`track\`, or every track with all_tracks: true; tap post-fx or post-fader; tail_seconds 0–30; into_track + into_slot: an empty slot, default the first empty track in the same row; stops playback while it renders). Volume, pan, mute and solo are set_track. Structure (up to ${MAX_TRACKS} tracks; a group is a track and counts): add (a new empty track; at: its position from 1, default after the selected one; name), add_group (the same, a group: a bus strip with no instrument or clips that its tracks play through), delete (track; a group's tracks stay and go where it went), group (tracks: a list of track numbers → a new group before the first, holding them; name), ungroup (track: a group; its tracks go where it went), output (track, output: a group's track number or "master": where its strip goes), freeze (renders the track's timeline through its modules and plays that instead: lighter on the CPU; only the track and the tracks it hears as a sidechain render, up to the end of its last region plus a tail, so it is quick even in a long song; stops playback while it renders; refused when it has no instrument or nothing on the timeline; its modules and clips can't change until unfreeze; a render that fails answers ok: false with error (render_timeout, module_stopped, module_not_ready, cancelled), stage, module, progress, retryable and recovery, and leaves the track as it was), unfreeze, flatten (a frozen track becomes an audio track for good: the sampler plays the frozen audio as one clip from bar 1; its modules, clips and their automation go; name, fader, pan, sends, output, strip tone and width stay; one undo step; it sounds when playback starts at or before bar 1). These answer with every track: {track, name, group?, output, frozen?}.`,
    inputSchema: obj({ action: enumOf(TRACK_ACTIONS), track: T, at: T, tracks: { type: 'array', minItems: 1, maxItems: MAX_TRACKS, items: T }, output: { type: ['integer', 'string'], description: 'the track number of a group, or "master"' }, name: { type: 'string', maxLength: 12 }, color: { type: ['string', 'integer'] }, editor: enumOf(['auto', 'roll', 'steps', 'tracker']), lock: { type: 'boolean' }, to: T, copy: { type: 'boolean' }, what: enumOf(['clip', 'scene', 'loop']), slot: S, scene: S, all_tracks: { type: 'boolean' }, tap: enumOf(['post-fx', 'post-fader']), tail_seconds: { type: 'number', minimum: 0, maximum: 30 }, into_track: T, into_slot: S }, ['action']),
    run(store, a) {
      const act = oneOf(a.action, TRACK_ACTIONS, 'action');
      if (act === 'bounce') return trackBounce(store, a);
      if ((STRUCTURE_ACTIONS as readonly string[]).includes(act)) return trackStructure(store, act as StructureAction, a);
      const i = track0(a.track);
      switch (act) {
        case 'rename': store.renameTrack(i, str(a.name, 'name', 12)); break;
        case 'color': {
          const c = typeof a.color === 'number' ? TRACK_COLORS[intIn(a.color, 1, 8, 'color') - 1]! : typeof a.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(a.color) ? a.color.toUpperCase() : null;
          if (!c) throw new ToolError('color must be 1–8 or #rrggbb');
          store.setTrackColor(i, c);
          break;
        }
        case 'editor': {
          const e = oneOf(a.editor, ['auto', 'roll', 'steps', 'tracker'] as const, 'editor');
          store.setTrackEditor(i, e === 'auto' ? undefined : e, opt(a.lock, (v) => bool(v, 'lock')));
          break;
        }
        case 'duplicate': store.duplicateTrack(i); break;
        case 'move': store.dropTrack(i, track0(a.to), opt(a.copy, (v) => bool(v, 'copy')) ?? false); break;
        case 'clear': store.clearTrack(i); break;
        case 'stop': store.stopTrack(i); break;
        case 'back_to_timeline': store.backToTimeline(i); break;
      }
      const t = store.project.tracks[store.track]!;
      return { ok: true, selected_track: store.track + 1, name: t.name, color: t.color, editor: t.editor ?? 'auto', status: store.status || undefined };
    },
  },
  {
    name: 'module',
    description: 'Work on a module in a chain (chain 0 instrument, 1–8 effects). track (and to_track) is a track from 1, a return "A".."H" or "master" (the master chain); returns and the master hold effects only, at chain 1–8. Actions: move (to_track, to_chain; copy: true for a copy), duplicate, bypass (on: true bypasses), reload, copy_settings / paste_settings (onto the same kind), reset_param (param), sidechain (from: a track number, "live" or "none"), arm_live / disarm_live (the live input; arming asks the person for the microphone), open_window / close_window / move_window (x, y, w, h in px) / show_in_card (its own interface), blend (an effect only: mix 0 dry .. 1 wet, default 1, the studio blends so any effect runs in parallel; mode "stereo", "mid" or "side": the effect processes only the mid or only the side and the rest passes; not on a frozen track).',
    inputSchema: obj({ action: enumOf(MODULE_ACTIONS), track: CHAIN_ARG, chain: CHAIN, to_track: CHAIN_ARG, to_chain: CHAIN, copy: { type: 'boolean' }, on: { type: 'boolean' }, param: { type: 'string' }, from: { type: ['string', 'integer'] }, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, mix: { type: 'number', minimum: 0, maximum: 1 }, mode: enumOf(['stereo', 'mid', 'side']) }, ['action']),
    async run(store, a) {
      const act = oneOf(a.action, MODULE_ACTIONS, 'action');
      if (act === 'arm_live') return { ok: await armInput(store), live: store.studio.live, note: 'the browser may ask the person to allow the microphone' };
      if (act === 'disarm_live') { store.disarmLive(); return { ok: true }; }
      const track = chain0(a.track), chain = intIn(a.chain, 0, MAX_CHAIN, 'chain');
      const ref = moduleIn(store.project, track, chain);
      switch (act) {
        case 'move': {
          const to = opt(a.to_track, (v) => chain0(v, 'to_track')) ?? track;
          const toChain = intIn(a.to_chain ?? (chain === 0 ? 0 : 1), 0, MAX_CHAIN, 'to_chain');
          if (!isTrackChain(to) && (chain === 0 || toChain === 0)) throw new ToolError(`${chainWords(to)} takes effects only: move an effect to chain 1–${MAX_CHAIN}`);
          if (isTrackChain(to) && chain !== 0 && toChain === 0) throw new ToolError('an effect goes to chain 1–8; chain 0 is the instrument');
          const before = JSON.stringify(store.project);
          store.dropModule({ track, slot: chain }, { track: to, slot: toChain }, opt(a.copy, (v) => bool(v, 'copy')) ?? false);
          if (JSON.stringify(store.project) === before && (to !== track || toChain !== chain)) throw new ToolError(store.status || `could not move it to ${chainWords(to)} chain ${toChain}`);
          break;
        }
        case 'duplicate': if (store.chainView(track).effects.length >= chainCapacity(track)) throw new ToolError(`${chainWords(track)} already has ${chainCapacity(track)} effects`); store.duplicateModule(track, chain); break;
        case 'bypass': if (!!ref.bypass !== (opt(a.on, (v) => bool(v, 'on')) ?? !ref.bypass)) store.toggleBypass(ref.id); break;
        case 'reload': {
          // Verified: ready is not enough, blocks must come back. Never report a reload that did not restore the module.
          const h = await store.studio.reloadVerified(ref.id);
          const ok = h.state === 'running' || h.state === 'idle';
          return { ok, health: healthOut(h), ...(ok ? {} : { note: h.error ? `still stopped: ${h.error}` : `reloaded but ${h.state}: module_health listen tells a silent module from silent music` }) };
        }
        case 'copy_settings': store.copyParams(ref); break;
        case 'paste_settings': if (!store.paramClipboard) throw new ToolError('nothing copied: copy_settings first'); store.pasteParams(ref); break;
        case 'reset_param': {
          const spec = store.hello(ref)?.params.find((p) => p.id === a.param);
          if (!spec) throw new ToolError(`no param "${String(a.param)}": call describe_module`);
          store.resetParam(ref, spec);
          break;
        }
        case 'sidechain': {
          const f = a.from === 'none' ? null : a.from === 'live' ? LIVE : track0(a.from);
          if (!store.hello(ref)?.sidechain && chain === 0 && f !== null) throw new ToolError('this instrument takes no sidechain');
          if (chain !== 0) throw new ToolError('only an instrument (chain 0) takes a sidechain');
          if (!store.setSidechain(track, f)) throw new ToolError(store.status || 'refused');
          break;
        }
        case 'open_window': if (!store.hello(ref)?.surface) throw new ToolError('this module has no interface of its own'); store.openWindow(ref.id); break;
        case 'close_window': store.closeWindow(ref.id); break;
        case 'move_window': store.moveWindow(ref.id, { ...(a.x !== undefined ? { x: numIn(a.x, -4000, 8000, 'x') } : {}), ...(a.y !== undefined ? { y: numIn(a.y, -4000, 8000, 'y') } : {}), ...(a.w !== undefined ? { w: numIn(a.w, 80, 8000, 'w') } : {}), ...(a.h !== undefined ? { h: numIn(a.h, 60, 8000, 'h') } : {}) }); break;
        case 'show_in_card': store.toggleCardSurface(ref.id); break;
        case 'blend': return slotBlend(store, ref, chain, a);
      }
      return { ok: true, status: store.status || undefined };
    },
  },
  {
    name: 'get_timeline',
    description: 'Read the timeline: each track\'s regions (id, slot, start bar, length in bars, offset into the clip in beats), markers, the loop brace, the cue, tempo points, automation lanes (the automation tool has their points) and scene follow actions. Bars count from 1.',
    inputSchema: obj({}),
    readOnly: true,
    run(store) {
      const a = store.arrangement;
      return {
        cue_bar: toBar(store.cue), playing_bar: store.songTick === null ? null : toBar(store.songTick),
        loop: { on: a.loop.on, start_bar: toBar(a.loop.startTick), end_bar: toBar(a.loop.endTick) },
        markers: a.markers.map((m) => ({ bar: toBar(m.tick), name: m.name })),
        lanes: a.lanes.map((l, i) => ({ track: i + 1, plays_from: store.tracks[i]?.source ?? 'timeline', regions: l.map(regionOut) })),
        meter: store.meter.segments,
        tempo: (a.tempo ?? []).map((p) => ({ bar: toBar(p.tick), bpm: p.bpm, ...(p.ramp ? { ramp_bars: barSpan(p.tick, p.ramp) } : {}) })),
        automation: (a.automation ?? []).map((l) => ({ module: l.device, param: l.param, points: l.points.length })),
        scene_follow: store.project.scenes.flatMap((s, r) => (s.follow ? [{ scene: r + 1, bars: s.follow.bars, then: s.follow.action, chance_percent: Math.round((s.follow.chance ?? 1) * 100) }] : [])),
      };
    },
  },
  {
    name: 'timeline',
    description: 'Edit the timeline (bars count from 1, fractions allowed): place_clip (track, slot, bar, bars?), place_scene (scene, bar, bars?), move_region (track, region, bar, to_track?, copy?), trim_region (start_bar?, length_bars?, offset_beats?), duplicate_region, delete_region, split_region (at bar), make_unique (its own copy of the clip), copy_region / cut_region, paste_region (onto track at bar), loop (on?, start_bar?, end_bar?), loop_region, add_marker (bar, name), remove_marker (bar), cue (bar: where play starts), seek (bar: move the playhead), back_to_timeline (every track).',
    inputSchema: obj({ action: enumOf(TIMELINE_ACTIONS), track: T, slot: S, scene: S, region: { type: 'string' }, bar: { type: 'number', minimum: 1 }, bars: { type: 'number', exclusiveMinimum: 0 }, to_track: T, copy: { type: 'boolean' }, start_bar: { type: 'number', minimum: 1 }, end_bar: { type: 'number', minimum: 1 }, length_bars: { type: 'number', exclusiveMinimum: 0 }, offset_beats: { type: 'number', minimum: 0 }, on: { type: 'boolean' }, name: { type: 'string', maxLength: 24 } }, ['action']),
    run(store, a) {
      const act = oneOf(a.action, TIMELINE_ACTIONS, 'action');
      const len = (at: number, v: unknown, w: string) => Math.max(1, spanTicks(at, numIn(v, 0.0625, 10_000, w)));
      switch (act) {
        case 'place_clip': {
          const track = track0(a.track), slot = slot0(a.slot);
          clipAt(store, track, slot);
          const at = opt(a.bar, barTicks) ?? store.cue;
          store.placeClip(track, slot, at, opt(a.bars, (v) => len(at, v, 'bars')));
          break;
        }
        case 'place_scene': {
          const r = intIn(a.scene, 1, SCENES, 'scene') - 1;
          if (!store.placeScene(r, opt(a.bar, barTicks) ?? store.cue, opt(a.bars, (v) => intIn(v, 1, 64, 'bars')))) throw new ToolError(`scene ${r + 1} has no clips`);
          break;
        }
        case 'move_region': {
          const track = track0(a.track), r = regionAt(store, track, a.region);
          store.dropRegion(track, r.id, { track: opt(a.to_track, track0) ?? track, start: opt(a.bar, barTicks) ?? r.startTick }, opt(a.copy, (v) => bool(v, 'copy')) ?? false);
          break;
        }
        case 'trim_region': {
          const track = track0(a.track), r = regionAt(store, track, a.region);
          const start = opt(a.start_bar, (v) => barTicks(v, 'start_bar'));
          const length = opt(a.length_bars, (v) => len(start ?? r.startTick, v, 'length_bars'));
          const offset = opt(a.offset_beats, (v) => Math.round(numIn(v, 0, 4096, 'offset_beats') * PPQ));
          store.updateRegion(track, r.id, (x) => ({ ...x, ...(start !== undefined ? { startTick: start } : {}), ...(length !== undefined ? { lengthTicks: length } : {}), ...(offset !== undefined ? { offsetTicks: offset } : {}) }));
          break;
        }
        case 'duplicate_region': { const track = track0(a.track); store.selectRegion(track, regionAt(store, track, a.region).id); store.duplicateRegion(); break; }
        case 'delete_region': { const track = track0(a.track); store.deleteRegion(track, regionAt(store, track, a.region).id); break; }
        case 'split_region': {
          const track = track0(a.track), r = regionAt(store, track, a.region);
          const at = barTicks(a.bar);
          if (at <= r.startTick || at >= regionEnd(r)) throw new ToolError('bar must be inside the region');
          store.splitRegion(track, r.id, at);
          break;
        }
        case 'make_unique': { const track = track0(a.track); store.makeRegionUnique(track, regionAt(store, track, a.region).id); break; }
        case 'copy_region': case 'cut_region': {
          const track = track0(a.track);
          store.selectRegion(track, regionAt(store, track, a.region).id);
          if (act === 'copy_region') store.copyRegion(); else store.cutRegion();
          break;
        }
        case 'paste_region': {
          if (!store.regionClipboard) throw new ToolError('nothing copied: copy_region first');
          store.select({ track: track0(a.track) });
          const cue = store.cue;
          store.setCue(opt(a.bar, barTicks) ?? cue);
          store.pasteRegion();
          store.setCue(cue);
          break;
        }
        case 'loop': {
          const on = opt(a.on, (v) => bool(v, 'on'));
          const s = opt(a.start_bar, (v) => barTicks(v, 'start_bar'));
          const e = opt(a.end_bar, (v) => barTicks(v, 'end_bar'));
          store.setLoop((l) => ({ startTick: s ?? l.startTick, endTick: e ?? l.endTick, on: on ?? (s === undefined && e === undefined ? !l.on : l.on) }));
          break;
        }
        case 'loop_region': { const track = track0(a.track); store.selectRegion(track, regionAt(store, track, a.region).id); store.loopSelection(); break; }
        case 'add_marker': store.addMarker(barTicks(a.bar), opt(a.name, (v) => str(v, 'name', 24))); break;
        case 'remove_marker': {
          const tick = barTicks(a.bar);
          if (!store.arrangement.markers.some((m) => m.tick === tick)) throw new ToolError(`no marker at bar ${String(a.bar)}`);
          store.removeMarker(tick);
          break;
        }
        case 'cue': store.setCue(barTicks(a.bar)); break;
        case 'seek': store.seek(barTicks(a.bar)); break;
        case 'back_to_timeline': store.backToTimeline(); break;
      }
      const sel = store.selectedRegion;
      return { ok: true, ...(sel ? { selected: { track: (store.region?.track ?? 0) + 1, ...regionOut(sel) } } : {}), status: store.status || undefined };
    },
  },
  {
    name: 'set_studio',
    description: 'Studio settings a person sets in the header and status bar: record (●: live notes and launches are recorded), metronome, swing (0–100 %), launch_quantise (1/16, 1/4, 1 BAR, 2 BARS, 4 BARS), master_db (-70 to 6), octave and velocity for played notes, horizon_ms (20, 150 or null for adaptive).',
    inputSchema: obj({ record: { type: 'boolean' }, metronome: { type: 'boolean' }, swing: { type: 'number', minimum: 0, maximum: 100 }, launch_quantise: enumOf(LAUNCH_QUANTA.map((q) => q.label)), master_db: { type: 'number', minimum: -70, maximum: 6 }, octave: { type: 'integer', minimum: 0, maximum: 8 }, velocity: { type: 'number', minimum: 0.05, maximum: 1 }, horizon_ms: { type: ['integer', 'null'], enum: [20, 150, null] } }),
    run(store, a) {
      if (a.record !== undefined) store.setRecording(bool(a.record, 'record'));
      if (a.metronome !== undefined) store.setMetronome(bool(a.metronome, 'metronome'));
      if (a.swing !== undefined) store.setSwing(numIn(a.swing, 0, 100, 'swing') / 100);
      if (a.launch_quantise !== undefined) store.setLaunchQuantum(LAUNCH_QUANTA.find((q) => q.label === oneOf(a.launch_quantise, LAUNCH_QUANTA.map((q) => q.label), 'launch_quantise'))!.ticks);
      if (a.master_db !== undefined) store.setMaster(numIn(a.master_db, -70, 6, 'master_db'));
      if (a.octave !== undefined) store.setOctave(intIn(a.octave, 0, 8, 'octave'));
      if (a.velocity !== undefined) store.setVelocity(numIn(a.velocity, 0.05, 1, 'velocity'));
      if (a.horizon_ms !== undefined) store.setHorizonLock(a.horizon_ms === null ? null : intIn(a.horizon_ms, 20, 150, 'horizon_ms'));
      const p = store.project;
      return { record: store.rec, metronome: store.metronome, swing: Math.round(p.swing * 100), launch_quantise: LAUNCH_QUANTA.find((q) => q.ticks === p.launchQuantum)?.label, master_db: p.masterVolume ?? 0, octave: store.octave, velocity: store.velocity, horizon_ms: store.studio.horizonLock };
    },
  },
  {
    name: 'play_notes',
    description: 'Play notes live on the selected track (or `track`), as the keyboard or a MIDI controller does. Each note starts `at` beats from now and lasts `length` beats at the current tempo. With record on and the transport playing, they are recorded into the playing clip. Returns once the last note ends.',
    inputSchema: obj({ track: T, notes: { type: 'array', maxItems: 256, items: obj({ pitch: { type: 'integer', minimum: 0, maximum: 127 }, at: { type: 'number', minimum: 0, maximum: 64 }, length: { type: 'number', exclusiveMinimum: 0, maximum: 16 }, velocity: { type: 'number', minimum: 0, maximum: 1 } }, ['pitch']) } }, ['notes']),
    async run(store, a) {
      if (a.track !== undefined) store.select({ track: track0(a.track) });
      if (!Array.isArray(a.notes) || !a.notes.length || a.notes.length > 256) throw new ToolError('notes must be a list of 1 to 256 notes');
      const beatMs = 60_000 / store.project.bpm;
      const ns = a.notes.map((n: Record<string, unknown>, i: number) => ({ pitch: intIn(n.pitch, 0, 127, `note ${i + 1} pitch`), at: (opt(n.at, (v) => numIn(v, 0, 64, 'at')) ?? 0) * beatMs, len: (opt(n.length, (v) => numIn(v, 0.01, 16, 'length')) ?? 0.5) * beatMs, vel: opt(n.velocity, (v) => numIn(v, 0, 1, 'velocity')) ?? store.velocity }));
      const end = Math.max(...ns.map((n) => n.at + n.len));
      if (end > 30_000) throw new ToolError('the notes would last longer than 30 seconds: send fewer or shorter');
      // A recorded release may be refused by a lock or an intervening undo.
      // Let the other notes finish before the transaction rolls back.
      const delay = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
      const played = await Promise.allSettled(ns.map(async n => {
        const release = delay(n.at + n.len);
        await delay(n.at);
        if (store.liveRender) throw new ToolError(RENDER_REASON);
        store.noteOn(n.pitch, n.vel);
        await release;
        store.noteOff(n.pitch);
      }));
      const failure = played.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
      await delay(30);
      return { ok: true, played: ns.length, track: store.track + 1 };
    },
  },
  {
    name: 'project',
    description: 'The project as a whole: new (empty), demo (the demo song), starter (a small groove); each of these keeps the song as a new project, so the open one stays as it was; '
      + 'open (exactly one of json: a .wubl.json file\'s text; data: a .wubl.zip or .wubl.json file\'s bytes as base64, up to ~11 MB; url: http(s), fetched by the page, so the server must allow CORS; use it for bigger files): '
      + 'the modules written here, samples and copies of modules loaded by address that the file carries are kept in this browser, the song goes on screen as a new project in PROJECTS (the one that was open keeps what it had), and it returns what came in (modules, samples, conversations: agent conversations the zip carried, kept in the new project) and what did not (skipped: used but not in the file, they stay stopped or silent; refused: samples the full store would not keep). '
      + 'save (downloads the song file for the person: a .wubl.zip carrying the modules written here, copies of modules loaded by address and the samples when it uses any, else a .wubl.json; with_conversations: true also puts this project\'s agent conversations in it (then always a .wubl.zip; only when the person asks: they are plain text and the file may be shared); returns the project\'s JSON; with_data: true also returns data, the zip\'s bytes as base64, when it is under ~11 MB: ask for it only to hand the file on, it is large), '
      + 'export_audio (mode: song, scene, scenes or timeline; renders a WAV and downloads it). Replacing the project is one undo step.',
    inputSchema: obj({ action: enumOf(PROJECT_ACTIONS), json: { type: 'string' }, data: { type: 'string' }, url: { type: 'string' }, mode: enumOf(['song', 'scene', 'scenes', 'timeline']), download: { type: 'boolean' }, with_data: { type: 'boolean' }, with_conversations: { type: 'boolean' } }, ['action']),
    async run(store, a, signal) {
      const act = oneOf(a.action, PROJECT_ACTIONS, 'action');
      switch (act) {
        // Each starts a new project: the one that was open keeps what it had.
        case 'new': await startProject(store, emptyProject()); break;
        case 'demo': await startProject(store, demoProject()); store.usePreset('ARRANGE'); break;
        case 'starter': await startProject(store, starterProject()); store.usePreset('COMPOSE'); break;
        case 'open': {
          const given = (['json', 'data', 'url'] as const).filter((k) => a[k] != null);
          if (given.length !== 1) throw new ToolError(given.length ? `open takes one of json, data or url, not ${given.join(' and ')}` : 'open needs json (a .wubl.json file\'s text), data (a song file\'s bytes as base64) or url');
          const bytes = a.json != null ? new TextEncoder().encode(str(a.json, 'json', 16 * 1024 * 1024))
            : a.data != null ? new Uint8Array(fromBase64(a.data))
            : new Uint8Array((await fetchBytes(a.url, 'song')).bytes);
          let r: OpenedNote;
          try { r = await openSongFile(store, bytes); } catch (e) { throw e instanceof ToolError ? e : new ToolError(e instanceof Error ? e.message : String(e)); }
          return { ok: true, name: store.project.name, tracks: store.project.tracks.filter((t) => t.instrument).length, modules: r.modules, samples: r.samples, ...(r.conversations ? { conversations: r.conversations } : {}), skipped: r.skipped, refused: r.refused, note: openedNote(r) };
        }
        case 'save': {
          const text = projectFileJson(store.project);
          const f = await songFile(store.project, a.with_conversations === true ? { conversationsOf: openId() } : {});
          if (a.download !== false) downloadBlob(new Blob([f.bytes as BlobPart], { type: f.type }), f.name);
          const zip = f.name.endsWith('.zip');
          // The whole answer (the json too) stays under the MCP body cap.
          const fits = base64Length(f.bytes.length) + text.length <= MAX_BASE64;
          const data = !zip || a.with_data !== true ? {} : fits ? { data: toBase64(f.bytes) } : { data_left_out: `the zip is ${Math.round(f.bytes.length / 104857.6) / 10} MB, over the ~11 MB that fits as base64${a.download !== false ? ': the person has the download' : ''}` };
          return { ok: true, file: f.name, bytes: f.bytes.length, json: text, modules: f.modules, samples: f.samples, ...(f.conversations ? { conversations: f.conversations } : {}), ...data, ...(f.missing.length ? { missing: f.missing } : {}) };
        }
        case 'export_audio': {
          const mode = opt(a.mode, (v) => oneOf(v, ['song', 'scene', 'scenes', 'timeline'] as const, 'mode')) ?? 'song';
          const blob = await store.exportScenes(mode, signal);
          if (!blob) throw new ToolError('nothing to export: the song has no clips');
          const name = `${fileName(store)}${mode === 'scene' ? `-${store.project.scenes[store.scene]?.name ?? store.scene + 1}` : ''}.wav`;
          if (a.download !== false) downloadBlob(blob, name);
          return { ok: true, file: name, bytes: blob.size, seconds: Math.round(((blob.size - 44) / 4 / 48_000) * 10) / 10 };
        }
      }
      return { ok: true, name: store.project.name, tracks: store.project.tracks.filter((t) => t.instrument).length };
    },
  },
  {
    name: 'layout',
    description: `What the person sees: centre view (${CENTRE.join(', ')}), bottom view (${BOTTOM.join(', ')}, or auto), right view (${RIGHT.join(', ')}, or auto), which panes are open (left, bottom, right), bottom maximised, focus (left, centre, bottom, right), and layouts: use (${BUILTIN_PRESETS.join(', ')} or a saved one), save (a name), delete. Changes no music.`,
    inputSchema: obj({ centre: enumOf(CENTRE), bottom: enumOf([...BOTTOM, 'auto']), right: enumOf([...RIGHT, 'auto']), left_open: { type: 'boolean' }, bottom_open: { type: 'boolean' }, right_open: { type: 'boolean' }, bottom_max: { type: 'boolean' }, focus: enumOf(['left', 'centre', 'bottom', 'right']), use: { type: 'string' }, save: { type: 'string', maxLength: 16 }, delete: { type: 'string' } }),
    readOnly: true,
    run(store, a) {
      if (a.use !== undefined) { const n = str(a.use, 'use', 16).toUpperCase(); if (!PRESETS[n] && !store.userPresets[n]) throw new ToolError(`no layout "${n}"`); store.usePreset(n); }
      const centre = opt(a.centre, (v) => oneOf(v, CENTRE, 'centre'));
      const bottom = opt(a.bottom, (v) => oneOf(v, [...BOTTOM, 'auto'] as const, 'bottom'));
      const right = opt(a.right, (v) => oneOf(v, [...RIGHT, 'auto'] as const, 'right'));
      const b = (v: unknown, w: string) => opt(v, (x) => bool(x, w));
      const lo = b(a.left_open, 'left_open'), bo = b(a.bottom_open, 'bottom_open'), ro = b(a.right_open, 'right_open'), bm = b(a.bottom_max, 'bottom_max');
      if ([centre, bottom, right, lo, bo, ro, bm].some((x) => x !== undefined)) {
        store.setLayout((l) => ({
          left: { open: lo ?? l.left.open },
          centre: { view: centre ?? l.centre.view },
          bottom: { open: bo ?? (bottom ? true : l.bottom.open), view: bottom === undefined ? l.bottom.view : bottom === 'auto' ? null : bottom, max: bm ?? l.bottom.max },
          right: { open: ro ?? (right ? true : l.right.open), view: right === undefined ? l.right.view : right === 'auto' ? null : right },
        }));
      }
      if (a.focus !== undefined) store.focus = oneOf(a.focus, ['left', 'centre', 'bottom', 'right'] as const, 'focus');
      if (a.save !== undefined) store.savePreset(str(a.save, 'save', 16));
      if (a.delete !== undefined) store.deletePreset(str(a.delete, 'delete', 16).toUpperCase());
      return { layout: store.layout, preset: store.preset || null, saved: Object.keys(store.userPresets), focus: store.focus };
    },
  },
];
