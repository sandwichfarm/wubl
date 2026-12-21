/**
 * Library tools for agents: projects and versions, stem export, presets, previews and MIDI mappings.
 * Each section below is owned by one feature; LIBRARY_TOOLS collects them.
 */
import type { AgentTool } from './args.ts';
import { bool as boolIn } from './args.ts';
import { isDryRun } from './dry-run.ts';
import { library, openId, openProject, newProject, saveVersion as saveVersionOf, restoreVersion, renameProject, deleteProject, ensureOpen, setInfo } from '../library.ts';
import { INFO_FIELDS, SONG_FIELDS, songFacts, type InfoFields, type SongFacts } from '../project-info.ts';
import type { ProjectInfo } from '../projects.ts';
import { contextOf, META_LIMITS } from '@wubl/engine';
import { render as renderExport, stemTracks, exportAndDownload } from '../export.ts';
import { RenderError } from '../audio/render-watch.ts';
import * as midiArgs from './args.ts';
import { SCENES as MIDI_SCENES } from '@wubl/engine';
import { midiMap, sourceLabel, targetLabel, type MidiTarget } from '../midi-map.ts';
import { MAX_TRACKS } from '@wubl/engine';
import { intIn, MAX_CHAIN, obj, oneOf, opt, str, ToolError, track0 } from './args.ts';
import { CHAIN_ARG, chain0, moduleIn } from './routing.ts';
import { BUNDLED_DEVICES } from '../generated/devices.ts';
import type { Store } from '../state.svelte.ts';
import { applyPreset, currentPreset, deletePreset, effective, listPresets, preview, presetName, presetNames, savePreset, search } from '../presets.ts';

// ---- projects + export_stems (section: PROJECTS) ----
const PROJECTS_ACTIONS = ['list', 'new', 'open', 'save_version', 'list_versions', 'restore_version', 'duplicate', 'rename', 'delete'] as const;
const EXPORT_WHAT = ['song', 'scene', 'loop'] as const;
const EXPORT_AS = ['mix', 'stems', 'mix+stems'] as const;
/** The song's facts as an agent reads them (seconds and bars null: the song is scenes only). */
export const factsOut = (f: SongFacts) => ({
  bpm: f.bpm, swing: f.swing, ...(f.key ? { key: f.key, key_from: f.keyFrom } : {}), seconds: f.seconds, bars: f.bars,
  tracks: f.tracks, groups: f.groups, returns: f.returns, clips: f.clips, scenes: f.scenes, modules: f.modules, samples: f.samples,
});
const projectOut = (p: ProjectInfo) => ({
  id: p.id, name: p.name, open: p.id === openId(), updated: new Date(p.updated).toISOString(),
  ...(p.tags?.length ? { tags: p.tags } : {}), ...(p.authors?.length ? { authors: p.authors } : {}),
  ...(p.facts ? { bpm: p.facts.bpm, ...(p.facts.key ? { key: p.facts.key } : {}), seconds: p.facts.seconds, tracks: p.facts.tracks } : {}),
  versions: p.versions.map((v) => ({ version: v.n, label: v.label, at: new Date(v.at).toISOString() })),
});
const strList = (v: unknown, what: string, max: number, len: number): string[] => {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new ToolError(`${what} must be a list of strings`);
  if (v.length > max) throw new ToolError(`at most ${max} ${what}`);
  return (v as string[]).map((x) => x.slice(0, len));
};
const PROJECT_TOOLS: AgentTool[] = [
  {
    name: 'projects',
    description: 'The projects kept in this studio (FILE › Projects…, ⌘O) and their named versions. list (query matches names, tags, authors, about and version labels; tag: one tag or a list, a project must have all; bpm: [min, max]); each project comes with its tags, authors, bpm, key, seconds and tracks; new (an empty song, kept as a new project); open (id); save_version (label: what changed; saves the song on screen as the next version of the open project, making it a project if needed); list_versions (id, default the open one); restore_version (id, version: the number shown as v1, v2…; one undo brings back what was on screen); duplicate (id; a fork of its song as a new project); rename (id, name); delete (id; the song on screen stays). Opening, new and restoring replace the song: one undo step.',
    inputSchema: { type: 'object', properties: { action: { type: 'string', enum: PROJECTS_ACTIONS }, id: { type: 'string' }, query: { type: 'string' }, tag: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] }, bpm: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }, label: { type: 'string' }, name: { type: 'string' }, version: { type: 'integer', minimum: 1 } }, required: ['action'], additionalProperties: false },
    async run(store: Store, a) {
      const act = oneOf(a.action, PROJECTS_ACTIONS, 'action');
      const known = async (v: unknown) => {
        const id = str(v, 'id', 200);
        const m = await library.get(id);
        if (!m) throw new ToolError(`no project with id ${id}: call projects list`);
        return m;
      };
      const name = (v: unknown) => { const n = str(v, 'name', 80).trim(); if (!n) throw new ToolError('name must not be blank'); return n; };
      switch (act) {
        case 'list': {
          const query = opt(a.query, (v) => str(v, 'query', 200)) ?? '';
          const tags = opt(a.tag, (v) => (typeof v === 'string' ? [v] : strList(v, 'tags', 24, 32))) ?? [];
          const bpm = opt(a.bpm, (v) => {
            if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) throw new ToolError('bpm must be [min, max]');
            return [Math.min(v[0], v[1]), Math.max(v[0], v[1])] as const;
          });
          return { projects: (await library.list({ query, tags: tags.map((t) => t.trim().toLowerCase()), ...(bpm ? { bpm } : {}) })).map(projectOut) };
        }
        case 'new': return { created: projectOut(await newProject(store, opt(a.name, name) ?? 'untitled')) };
        case 'open': return { opened: projectOut(await openProject(store, (await known(a.id)).id)) };
        case 'save_version': {
          const r = await saveVersionOf(store, opt(a.label, (v) => str(v, 'label', 80)));
          return { project: r.project.name, id: r.project.id, saved: { version: r.version.n, label: r.version.label } };
        }
        case 'list_versions': {
          const m = a.id === undefined ? await ensureOpen(store) : await known(a.id);
          return projectOut(m);
        }
        case 'restore_version': {
          const m = await known(a.id);
          const n = intIn(a.version, 1, 100_000, 'version');
          if (!m.versions.some((v) => v.n === n)) throw new ToolError(`${m.name} has no v${n}: it has ${m.versions.map((v) => `v${v.n}`).join(', ') || 'no versions'}`);
          const v = await restoreVersion(store, m.id, n);
          return { restored: { project: m.name, version: v.n, label: v.label } };
        }
        case 'duplicate': return { created: projectOut(await library.duplicate((await known(a.id)).id, opt(a.name, name))) };
        case 'rename': return { renamed: projectOut(await renameProject(store, (await known(a.id)).id, name(a.name))) };
        case 'delete': { const m = await known(a.id); await deleteProject(m.id); return { deleted: m.name }; }
      }
    },
  },
  {
    name: 'project_info',
    description: 'The open project\'s info (FILE › Project info…, ⌘⇧I). get: what the musician says about the song (title, authors, tags, about) and what the song says about itself (song: bpm, swing, key from the brief, seconds and bars on the timeline, tracks, groups, returns, clips, scenes in use, modules, samples), with created, updated and the number of versions, its licence (an SPDX id; null: the default from settings) and, for a song opened from DISCOVER, opened_from (whose song and its licence). The licence is read only for you: only the musician sets it. set: fields { title?, authors?: [names], tags?: [words], about? }; each one given replaces that field. Keep tags short and lower case (genre, mood, state such as sketch or finished). You may add yourself to authors, never remove a person. The song fields can\'t be written here: change the song (transport for bpm and swing, brief for the key). One undo step; the musician can lock it (lock word info).',
    inputSchema: obj({ action: { type: 'string', enum: ['get', 'set'] }, fields: { type: 'object' } }, ['action']),
    async run(store: Store, a) {
      const act = oneOf(a.action, ['get', 'set'] as const, 'action');
      const out = async () => {
        const p = store.project;
        const m = isDryRun(store) ? null : await ensureOpen(store).catch(() => null);
        return {
          ...(m ? { id: m.id } : {}), title: p.name, authors: p.meta?.authors ?? [], tags: p.meta?.tags ?? [], about: p.meta?.about ?? '',
          license: p.meta?.license ?? null, ...(p.meta?.origin ? { opened_from: p.meta.origin } : {}),
          song: factsOut(songFacts(p)),
          ...(m ? { created: new Date(m.created).toISOString(), updated: new Date(m.updated).toISOString(), versions: m.versions.length } : {}),
          ...((contextOf(p).locks ?? []).includes('info') ? { locked: true } : {}),
        };
      };
      if (act === 'get') return out();
      const f = a.fields;
      if (!f || typeof f !== 'object' || Array.isArray(f)) throw new ToolError('fields must be an object, e.g. {"tags":["lofi","night"]}');
      const keys = Object.keys(f as object);
      if (!keys.length) throw new ToolError(`fields is empty: give any of ${INFO_FIELDS.join(', ')}`);
      for (const k of keys) {
        if (k in SONG_FIELDS) throw new ToolError(`${k} comes from the song and can't be written here: change it with ${SONG_FIELDS[k]}`);
        if (k === 'license') throw new ToolError('the licence is the musician\'s to choose: ask them to set it in PROJECT INFO › LICENCE');
        if (!(INFO_FIELDS as readonly string[]).includes(k)) throw new ToolError(`unknown field ${k}; the fields are ${INFO_FIELDS.join(', ')}`);
      }
      const r = f as Record<string, unknown>;
      const fields: { -readonly [K in keyof InfoFields]: InfoFields[K] } = {};
      if (r.title !== undefined) fields.title = str(r.title, 'title', 80);
      if (r.about !== undefined) fields.about = str(r.about, 'about', META_LIMITS.about);
      if (r.tags !== undefined) fields.tags = strList(r.tags, 'tags', META_LIMITS.tags, META_LIMITS.tag);
      if (r.authors !== undefined) {
        const next = strList(r.authors, 'authors', META_LIMITS.authors, META_LIMITS.author);
        const gone = (store.project.meta?.authors ?? []).filter((x) => !next.some((y) => y.trim().toLowerCase() === x.toLowerCase()));
        if (gone.length) throw new ToolError(`authors are people: an agent can add a name but not remove one (${gone.join(', ')} would go). Ask the musician to remove names in PROJECT INFO`);
        fields.authors = next;
      }
      try { setInfo(store, fields); } catch (e) { throw new ToolError(e instanceof Error ? e.message : String(e)); }
      return { changed: keys, ...(await out()) };
    },
  },
  {
    name: 'export_stems',
    description: 'Render audio as the EXPORT dialog (⌘E) does. what: song (the timeline if it has regions, else every scene twice), scene (the selected scene ×4) or loop (the timeline loop brace; fails if none). as: mix (one WAV), stems (one WAV per track, post-fader, all the same length) or mix+stems. tail: 0, 2 or 4 seconds. tracks: the 1-based tracks to stem (default every track with an instrument). download (default true) saves the files for the person. Returns file names and byte sizes.',
    inputSchema: { type: 'object', properties: { what: { type: 'string', enum: EXPORT_WHAT }, as: { type: 'string', enum: EXPORT_AS }, tail: { type: 'number', enum: [0, 2, 4] }, tracks: { type: 'array', items: { type: 'integer', minimum: 1, maximum: MAX_TRACKS } }, download: { type: 'boolean' } }, additionalProperties: false },
    async run(store: Store, a, signal) {
      const what = opt(a.what, (v) => oneOf(v, EXPORT_WHAT, 'what')) ?? 'song';
      const as = opt(a.as, (v) => oneOf(v, EXPORT_AS, 'as')) ?? 'stems';
      const tail = opt(a.tail, (v) => { if (v !== 0 && v !== 2 && v !== 4) throw new ToolError('tail must be 0, 2 or 4'); return v; }) ?? 2;
      const tracks = opt(a.tracks, (v) => {
        if (!Array.isArray(v) || v.length === 0) throw new ToolError('tracks must be a non-empty list of track numbers');
        const ok = new Set(stemTracks(store));
        return v.map((x) => { const t = track0(x); if (!ok.has(t)) throw new ToolError(`track ${t + 1} has no instrument, so it has no stem`); return t; });
      });
      const download = opt(a.download, (v) => boolIn(v, 'download')) ?? true;
      const opts = { what, as, tail, ...(tracks ? { tracks } : {}) };
      try {
        const files = await (download ? exportAndDownload : renderExport)(store, opts, { signal });
        return { files: files.map((f) => ({ name: f.name, bytes: f.blob.size, ...(f.track !== undefined ? { track: f.track + 1 } : {}) })), downloaded: download };
      } catch (e) {
        const lacks = e instanceof RenderError && e.diagnostic.error === 'module_not_ready';
        throw new ToolError(`${e instanceof Error ? e.message : String(e)}${lacks ? '. Run module_health with action "recover", then export again. A failed effect can also be bypassed.' : ''}`);
      }
    },
  },
];
// ---- end PROJECTS ----

// ---- presets + preview (section: PRESETS) ----
const PRESET_TOOLS: AgentTool[] = [
  {
    name: 'presets',
    description: 'Module presets (PARAMS › PRESET, BROWSER search). list: the presets of the module at track + module (1 = instrument, 2–9 = effects; track "A".."H" / "master" for a return\'s or the master\'s effects): INIT (every param at its default), the module\'s factory presets (with a note on each), then the musician\'s own (yours); apply / save (as name; INIT and factory presets cannot be overwritten) / delete one of yours by name; search: modules and presets whose names match query (a module\'s factory presets are searchable once it has been on a track this session). Applying is one undo step.',
    inputSchema: obj({ action: { type: 'string', enum: ['list', 'apply', 'save', 'delete', 'search'] }, track: CHAIN_ARG, module: { type: 'integer', minimum: 1, maximum: 3 }, name: { type: 'string', maxLength: 16 }, query: { type: 'string', maxLength: 80 } }, ['action']),
    run(store, a) {
      const action = oneOf(a.action, ['list', 'apply', 'save', 'delete', 'search'], 'action');
      if (action === 'search') return { results: search(str(a.query, 'query', 80), moduleCatalogue(store), (k) => presetNames(k, store.studio.helloOfKind(k)?.presets)).map((h) => ({ kind: h.kind, module: h.title, role: h.role, ...(h.preset ? { preset: h.preset } : {}) })) };
      const { ref, specs, factory } = moduleAt(store, a.track, a.module);
      const list = listPresets(ref.kind, specs, factory);
      if (action === 'list') return { kind: ref.kind, current: currentPreset(ref, specs, factory), presets: list.map((p) => ({ name: p.name, ...(p.user ? { yours: true } : {}), ...(p.factory ? { factory: true } : {}), ...(p.note ? { note: p.note } : {}) })) };
      const name = presetName(str(a.name, 'name', 16));
      if (action === 'apply') {
        const p = list.find((x) => x.name === name);
        if (!p) throw new ToolError(`no preset ${name}: try ${list.map((x) => x.name).join(', ')}`);
        applyPreset(store, ref, specs, p);
        return { applied: name };
      }
      if (action === 'save') {
        const n = savePreset(ref.kind, name, effective(ref, specs), factory);
        if (!n) throw new ToolError(`can't save as ${name || 'an empty name'} (INIT and factory presets are bundled: pick another name)`);
        return { saved: n };
      }
      if (!deletePreset(ref.kind, name)) throw new ToolError(`no preset of yours called ${name}`);
      return { deleted: name };
    },
  },
  {
    name: 'preview',
    description: 'Hear a module, or one of its presets, without changing the song: a short phrase is played live on a track that already has that module (the selected track first). kind is a module kind from presets search; preset is optional.',
    inputSchema: obj({ kind: { type: 'string', maxLength: 200 }, preset: { type: 'string', maxLength: 16 } }, ['kind']),
    readOnly: true,
    run(store, a) {
      const kind = str(a.kind, 'kind', 200);
      if (!moduleCatalogue(store).some((m) => m.kind === kind)) throw new ToolError(`no module ${kind}: use presets search to find one`);
      const preset = opt(a.preset, (v) => presetName(str(v, 'preset', 16)));
      const track = preview(store, kind, preset);
      if (track === null) throw new ToolError(`no track has ${kind}: add it to a track first`);
      return { previewed: kind, ...(preset ? { preset } : {}), track: track + 1 };
    },
  },
];

function moduleCatalogue(store: Store) {
  return [
    ...BUNDLED_DEVICES.map((d) => ({ kind: d.id, title: d.title.replace('fx-', ''), role: d.role })),
    ...store.loaded.map((m) => ({ kind: m.address, title: m.title, role: m.role })),
  ];
}
function moduleAt(store: Store, track: unknown, module: unknown) {
  // module 1 = instrument, 2.. = effects; a return ("A".."H") or "master" holds effects only, from 2.
  const ref = moduleIn(store.project, chain0(track ?? store.track + 1), intIn(module ?? 1, 1, MAX_CHAIN + 1, 'module') - 1);
  const hello = store.hello(ref);
  if (!hello) throw new ToolError('that module is still loading');
  return { ref, specs: hello.params, factory: hello.presets };
}
// ---- end PRESETS ----

// ---- midi_map (section: MIDI) ----
const MIDI_TARGETS = ['param', 'volume', 'scene', 'play', 'stop', 'record'] as const;
const MIDI_ACTIONS = ['list', 'map', 'clear'] as const;
const midiList = (store: Parameters<AgentTool['run']>[0]) => midiMap.mappings.map((m, i) => ({
  mapping: i + 1, source: m.type, number: m.number, channel: m.channel || 'any', label: `${sourceLabel(m)} → ${targetLabel(store, m.target)}`,
  target: m.target.kind === 'param' ? { target: 'param', track: m.target.track + 1, chain: m.target.chain, param: m.target.param }
    : m.target.kind === 'volume' ? { target: 'volume', track: m.target.track + 1 }
    : m.target.kind === 'scene' ? { target: 'scene', scene: m.target.row + 1 } : { target: m.target.action },
}));
const MIDI_TOOLS: AgentTool[] = [
  {
    name: 'midi_map',
    description: 'The person\'s MIDI controller mappings (theirs, kept across songs; no hardware needed to set them). list: every mapping. map: cc or note (0–127) on channel (1–16, or "any") drives a target: "param" (track, chain 0 instrument / 1–8 effects, param id or name; the CC 0–127 spans the param\'s range), "volume" (track; −70 to +6 dB), "scene" (scene number; a note or CC ≥ 64 launches it), "play" (toggles play/stop), "stop", "record" (toggles record). A source drives one target and a target answers one source, so mapping again replaces. clear: mapping (its number from list), or a cc / note, or nothing for every mapping.',
    inputSchema: midiArgs.obj({
      action: { type: 'string', enum: ['list', 'map', 'clear'] },
      cc: { type: 'integer', minimum: 0, maximum: 127 }, note: { type: 'integer', minimum: 0, maximum: 127 },
      channel: { type: ['integer', 'string'], description: '1–16 or "any" (default any)' },
      target: { type: 'string', enum: ['param', 'volume', 'scene', 'play', 'stop', 'record'] },
      track: { type: 'integer', minimum: 1 }, chain: { type: 'integer', minimum: 0, maximum: MAX_CHAIN }, param: { type: 'string' },
      scene: { type: 'integer', minimum: 1 }, mapping: { type: 'integer', minimum: 1 },
    }, ['action']),
    run(store, input) {
      const act = midiArgs.oneOf(input.action, MIDI_ACTIONS, 'action');
      if (act === 'list') return { mappings: midiList(store) };
      const src = (): { type: 'cc' | 'note'; number: number } | undefined => {
        if (input.cc !== undefined && input.note !== undefined) throw new midiArgs.ToolError('give cc or note, not both');
        if (input.cc !== undefined) return { type: 'cc', number: midiArgs.intIn(input.cc, 0, 127, 'cc') };
        if (input.note !== undefined) return { type: 'note', number: midiArgs.intIn(input.note, 0, 127, 'note') };
        return undefined;
      };
      const channel = input.channel === undefined || input.channel === 'any' ? 0 : midiArgs.intIn(input.channel, 1, 16, 'channel (or "any")');
      if (act === 'clear') {
        if (input.mapping !== undefined) {
          const i = midiArgs.intIn(input.mapping, 1, Math.max(1, midiMap.mappings.length), 'mapping') - 1;
          if (!midiMap.mappings[i]) throw new midiArgs.ToolError('there are no mappings to clear');
          midiMap.clear(i);
        } else {
          const s = src();
          if (!s) midiMap.clear();
          else {
            const i = midiMap.mappings.findIndex((m) => m.type === s.type && m.number === s.number && (input.channel === undefined || m.channel === channel));
            if (i < 0) throw new midiArgs.ToolError(`no mapping for ${s.type} ${s.number}`);
            midiMap.clear(i);
          }
        }
        return { ok: true, mappings: midiList(store) };
      }
      const s = src();
      if (!s) throw new midiArgs.ToolError('map needs cc or note (0–127)');
      const kind = midiArgs.oneOf(input.target, MIDI_TARGETS, 'target');
      let target: MidiTarget;
      if (kind === 'param') {
        const track = midiArgs.track0(input.track);
        const chain = midiArgs.intIn(input.chain ?? 0, 0, MAX_CHAIN, 'chain');
        const t = store.project.tracks[track]!;
        const ref = chain === 0 ? t.instrument : t.effects[chain - 1] ?? null;
        if (!ref) throw new midiArgs.ToolError(`track ${track + 1} has no module in chain ${chain}`);
        const want = midiArgs.str(input.param, 'param', 100);
        const params = store.info(ref)?.hello?.params;
        if (!params) throw new midiArgs.ToolError(`the module on track ${track + 1} chain ${chain} is still loading; try again`);
        const p = params.find((x) => x.id === want) ?? params.find((x) => x.name.toLowerCase() === want.toLowerCase());
        if (!p) throw new midiArgs.ToolError(`no param "${want}"; this module has ${params.map((x) => x.id).join(', ')}`);
        target = { kind: 'param', track, chain, param: p.id };
      } else if (kind === 'volume') target = { kind: 'volume', track: midiArgs.track0(input.track) };
      else if (kind === 'scene') target = { kind: 'scene', row: midiArgs.intIn(input.scene, 1, MIDI_SCENES, 'scene') - 1 };
      else target = { kind: 'transport', action: kind };
      const m = midiMap.map({ ...s, channel, target });
      return { ok: true, mapped: `${sourceLabel(m)} → ${targetLabel(store, m.target)}`, mappings: midiList(store) };
    },
  },
];
// ---- end MIDI ----

export const LIBRARY_TOOLS: AgentTool[] = [...PROJECT_TOOLS, ...PRESET_TOOLS, ...MIDI_TOOLS];
