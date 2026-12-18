/**
 * Creative context for agents: the brief, track roles, notes and decisions with their reasons, named motifs and
 * the musician's locks (brief); named sections of the song and bar surgery across every track (sections); saved
 * variants of the whole project to try ideas side by side and keep only the parts that win (variant).
 */
import { allChains, SCENES, contextOf, MAX_VARIANTS, newId, normalizeBrief, normalizeTargets, TARGET_KEYS, withoutContext, type ContextNote, type Project, type Section, type Variant, MAX_TRACKS } from '@wubl/engine';
import type { Store } from '../state.svelte.ts';
import { copyTime, insertTime, layoutSections, removeTime } from '../music/sections.ts';
import { loudness, spectrum, stereo } from '../analysis/audio.ts';
import { PROFILES, targetsFrom } from '../analysis/judge.ts';
import { getSample } from '../samples.ts';
import { resolveSample } from './tools-audio.ts';
import { barTicks, barSpan, spanTicks, songMeter, intIn, numIn, obj, oneOf, opt, str, toBar, ToolError, track0, type AgentTool, MAX_CHAIN } from './args.ts';
import { chainWords } from './routing.ts';

const T = { type: 'integer', minimum: 1, maximum: MAX_TRACKS };
const enumOf = (xs: readonly string[]) => ({ type: 'string', enum: xs });
const BAR = { type: 'number', minimum: 1 };

const BRIEF_ACTIONS = ['get', 'set', 'role', 'note', 'motif', 'forget_motif', 'targets'] as const;
const SECTION_ACTIONS = ['list', 'set', 'edit', 'insert_bars', 'remove_bars', 'duplicate', 'remove', 'move_to'] as const;
const VARIANT_ACTIONS = ['save', 'list', 'diff', 'restore', 'adopt', 'delete'] as const;
const ADOPT = ['track', 'clip', 'module', 'mix', 'arrangement', 'tempo'] as const;

const bars = (from: number, ticks: number) => Math.round(barSpan(from, ticks) * 1000) / 1000;

/** A lock id in words: what it holds. */
function lockOut(p: Project, id: string): string {
  if (id === 'tempo' || id === 'arrangement' || id === 'brief') return `the ${id}`;
  if (id === 'info') return 'the project info';
  const ti = p.tracks.findIndex((t) => t.id === id);
  if (ti >= 0) return `track ${ti + 1} ${p.tracks[ti]!.name}`;
  for (const [i, t] of p.tracks.entries()) for (const [s, c] of t.slots.entries()) if (c?.id === id) return `clip ${c.name} (track ${i + 1} slot ${s + 1})`;
  const [dev, param] = id.split(':');
  for (const c of allChains(p)) {
    const all = [c.instrument, ...c.effects];
    const j = all.findIndex((d) => d?.id === dev);
    if (j >= 0) return `${param ? `param ${param} of ` : ''}${all[j]!.kind} (${chainWords(c.chain)} chain ${j})`;
  }
  return id;
}

const sectionOut = (s: Section) => ({ name: s.name, start_bar: toBar(s.startTick), bars: bars(s.startTick, s.lengthTicks), ...(s.energy !== undefined ? { energy: s.energy } : {}), ...(s.description ? { description: s.description } : {}) });

function sectionByName(p: Project, v: unknown): Section {
  const name = str(v, 'section', 40).trim().toLowerCase();
  const list = contextOf(p).sections ?? [];
  const s = list.find((x) => x.name.toLowerCase() === name);
  if (!s) throw new ToolError(`no section "${String(v)}"${list.length ? `: there are ${list.map((x) => x.name).join(', ')}` : ': call sections with action set first'}`);
  return s;
}

function variantByName(p: Project, v: unknown): Variant {
  const q = str(v, 'variant', 40).trim().toLowerCase();
  const list = contextOf(p).variants ?? [];
  const hit = list.find((x) => x.name.toLowerCase() === q || x.id === q);
  if (!hit) throw new ToolError(`no variant "${String(v)}"${list.length ? `: there are ${list.map((x) => x.name).join(', ')}` : ': save one first'}`);
  return hit;
}

const json = (x: unknown) => JSON.stringify(x);

/** What differs between two projects, in a few lines a person (or an agent) can read. */
export function projectDiff(a: Project, b: Project): string[] {
  const out: string[] = [];
  if (a.bpm !== b.bpm) out.push(`tempo ${a.bpm} → ${b.bpm}`);
  if (a.swing !== b.swing) out.push(`swing ${a.swing} → ${b.swing}`);
  for (let i = 0; i < Math.max(a.tracks.length, b.tracks.length); i++) {
    const x = a.tracks[i], y = b.tracks[i];
    if (!x || !y || json(x) === json(y)) continue;
    const what: string[] = [];
    if (x.name !== y.name) what.push(`name ${x.name} → ${y.name}`);
    if (json(x.instrument?.kind) !== json(y.instrument?.kind)) what.push(`instrument ${x.instrument?.kind ?? 'none'} → ${y.instrument?.kind ?? 'none'}`);
    else if (json(x.instrument?.params) !== json(y.instrument?.params)) what.push('instrument params');
    if (json(x.effects.map((e) => e.kind)) !== json(y.effects.map((e) => e.kind))) what.push(`effects ${x.effects.map((e) => e.kind).join('+') || 'none'} → ${y.effects.map((e) => e.kind).join('+') || 'none'}`);
    else if (json(x.effects) !== json(y.effects)) what.push('effect params');
    if (x.volume !== y.volume || x.pan !== y.pan || x.mute !== y.mute || x.solo !== y.solo || json(x.sends) !== json(y.sends)) what.push('mix');
    const clips = x.slots.map((c, s) => (json(c) !== json(y.slots[s]) ? s + 1 : 0)).filter(Boolean);
    if (clips.length) what.push(`clips in slot ${clips.join(', ')}`);
    out.push(`track ${i + 1} ${y.name}: ${what.join('; ') || 'changed'}`);
  }
  if (json(a.returns) !== json(b.returns)) out.push('returns');
  if (json(a.masterEffects) !== json(b.masterEffects) || a.masterVolume !== b.masterVolume) out.push('master');
  if (json(a.arrangement?.lanes) !== json(b.arrangement?.lanes)) out.push('timeline regions');
  if (json(a.arrangement?.automation) !== json(b.arrangement?.automation)) out.push('automation');
  if (json(a.arrangement?.tempo) !== json(b.arrangement?.tempo)) out.push('tempo map');
  return out;
}

function addNote(store: Store, n: Omit<ContextNote, 'id' | 'at' | 'by'>) {
  store.editContext((c) => ({ ...c, notes: [...(c.notes ?? []), { id: newId('note'), at: Date.now(), by: 'agent', ...n }] }), n.kind === 'decision' ? 'decision' : 'note');
}

export const CONTEXT_TOOLS: readonly AgentTool[] = [
  {
    name: 'brief',
    description: 'The project\'s creative context, saved with it: read it at the start of a session and keep it current. get: the brief (title, genre, key, bpm, mood, production intentions, constraints, references, text), track roles, recent notes and decisions, sections, motifs, and what the musician has LOCKED (you can\'t change those; only they can lock or unlock). set: brief fields to change (fields: {…}; replace: true starts from empty, keeping targets unless fields has them). role: track + role (bass, lead, drums, pad…; empty removes). note: text, kind note | decision | preference, why (the reason, for decisions), about (what it concerns): record creative decisions with their reasons so the musician (and your next session) can see why. motif: name, track, slot, description: name a musical idea to preserve. forget_motif: name. targets (only when the musician asks): what the mix is measured against instead of a genre\'s rough norms; targets: { lufs, true_peak, lra, crest, tilt, width, low, low_mid, mid, high } each { min?, max? } (band groups are dB shares: low 20–250 Hz, low_mid 250–500, mid 500–2k, high 2k–20k), profile: a built-in profile id (' + PROFILES.map((p) => p.id).join(', ') + ') to use instead of the one the genre picks, from_sample: a stored sample to measure the ranges on (a reference recording), clear: true removes them.',
    inputSchema: obj({
      action: enumOf(BRIEF_ACTIONS), fields: { type: 'object' }, replace: { type: 'boolean' }, track: T, role: { type: 'string', maxLength: 40 },
      text: { type: 'string', maxLength: 2000 }, kind: enumOf(['note', 'decision', 'preference']), why: { type: 'string', maxLength: 2000 }, about: { type: 'string', maxLength: 120 },
      name: { type: 'string', maxLength: 40 }, slot: { type: 'integer', minimum: 1, maximum: SCENES }, description: { type: 'string', maxLength: 400 }, notes: { type: 'integer', minimum: 0, maximum: 200 },
      targets: { type: 'object' }, profile: enumOf(PROFILES.map((p) => p.id)), from_sample: { type: 'string' }, clear: { type: 'boolean' },
    }, ['action']),
    async run(store, a) {
      const act = oneOf(a.action, BRIEF_ACTIONS, 'action');
      const p = store.project;
      switch (act) {
        case 'set': {
          if (!a.fields || typeof a.fields !== 'object' || Array.isArray(a.fields)) throw new ToolError('fields must be an object: title, genre, key, bpm, mood, production, constraints, references, text');
          const allowed = ['title', 'genre', 'key', 'bpm', 'mood', 'production', 'constraints', 'references', 'text', 'targets'];
          const bad = Object.keys(a.fields).filter((k) => !allowed.includes(k));
          if (bad.length) throw new ToolError(`unknown brief field ${bad.join(', ')}; fields are ${allowed.join(', ')}`);
          // Targets are the musician's measuring stick: replacing the brief's words keeps them unless they are given.
          const keep = a.replace === true ? { targets: contextOf(p).brief?.targets } : contextOf(p).brief;
          const merged = normalizeBrief({ ...keep, ...(a.fields as object) });
          store.editContext((c) => ({ ...c, brief: merged }), 'brief');
          break;
        }
        case 'role': {
          const t = p.tracks[track0(a.track)]!;
          const role = typeof a.role === 'string' ? a.role.trim().slice(0, 40) : '';
          store.editContext((c) => {
            const roles = { ...(c.roles ?? {}) };
            if (role) roles[t.id] = role; else delete roles[t.id];
            return { ...c, roles };
          }, `role ${t.name}`);
          break;
        }
        case 'note':
          addNote(store, { kind: opt(a.kind, (v) => oneOf(v, ['note', 'decision', 'preference'] as const, 'kind')) ?? 'note', text: str(a.text, 'text', 2000), ...(typeof a.why === 'string' && a.why.trim() ? { why: a.why } : {}), ...(typeof a.about === 'string' && a.about.trim() ? { about: a.about } : {}) });
          break;
        case 'motif': {
          const ti = track0(a.track);
          const t = p.tracks[ti]!;
          const slot = opt(a.slot, (v) => intIn(v, 1, SCENES, 'slot') - 1);
          const clip = slot !== undefined ? t.slots[slot] : undefined;
          if (slot !== undefined && !clip) throw new ToolError(`track ${ti + 1} slot ${slot + 1} is empty`);
          const name = str(a.name, 'name', 40).trim();
          store.editContext((c) => ({ ...c, motifs: [...(c.motifs ?? []).filter((m) => m.name.toLowerCase() !== name.toLowerCase()), { name, track: t.id, ...(clip ? { clip: clip.id } : {}), ...(typeof a.description === 'string' ? { description: a.description } : {}) }] }), `motif ${name}`);
          break;
        }
        case 'forget_motif': {
          const name = str(a.name, 'name', 40).trim().toLowerCase();
          store.editContext((c) => ({ ...c, motifs: (c.motifs ?? []).filter((m) => m.name.toLowerCase() !== name) }), 'forget motif');
          break;
        }
        case 'targets': {
          let next: Record<string, unknown> = a.clear === true ? {} : { ...(contextOf(p).brief?.targets ?? {}) };
          if (a.from_sample !== undefined) {
            const id = resolveSample(store, a.from_sample);
            const pcm = await getSample(id);
            if (!pcm) throw new ToolError('that sample\'s audio is not in this browser');
            const sr = 48000;
            next = { ...(next.profile ? { profile: next.profile } : {}), ...targetsFrom(store.audioWork.info(id)?.name ?? id, { loudness: loudness(pcm, sr), stereo: stereo(pcm), spectrum: spectrum(pcm, sr) }) };
          }
          if (a.targets !== undefined) {
            if (!a.targets || typeof a.targets !== 'object' || Array.isArray(a.targets)) throw new ToolError(`targets is an object of { min?, max? } ranges: ${TARGET_KEYS.join(', ')}`);
            const bad = Object.keys(a.targets).filter((k) => !(TARGET_KEYS as readonly string[]).includes(k) && k !== 'from');
            if (bad.length) throw new ToolError(`unknown target ${bad.join(', ')}; targets are ${TARGET_KEYS.join(', ')}`);
            next = { ...next, ...(a.targets as object) };
          }
          if (a.profile !== undefined) next.profile = oneOf(a.profile, PROFILES.map((x) => x.id), 'profile');
          const targets = normalizeTargets(next);
          const brief = normalizeBrief({ ...(contextOf(p).brief ?? {}), targets });
          store.editContext((c) => ({ ...c, brief }), 'targets');
          break;
        }
        case 'get': break;
      }
      const c = contextOf(store.project);
      const q = store.project;
      const keep = opt(a.notes, (v) => intIn(v, 0, 200, 'notes')) ?? 20;
      const where = (trackId: string, clipId?: string) => {
        const i = q.tracks.findIndex((t) => t.id === trackId);
        const s = clipId ? q.tracks[i]?.slots.findIndex((x) => x?.id === clipId) ?? -1 : -1;
        return { track: i + 1, ...(s >= 0 ? { slot: s + 1 } : {}) };
      };
      return {
        ...(act === 'get' ? {} : { ok: true }),
        brief: c.brief ?? null,
        roles: q.tracks.flatMap((t, i) => (c.roles?.[t.id] ? [{ track: i + 1, name: t.name, role: c.roles[t.id] }] : [])),
        locked: (c.locks ?? []).map((id) => lockOut(q, id)),
        mode: store.agentMode,
        ...(store.agentMode === 'assist' ? { may_change: q.tracks.flatMap((t, i) => (store.agentScope.includes(t.id) ? [`track ${i + 1} ${t.name}`] : [])) } : {}),
        sections: (c.sections ?? []).map(sectionOut),
        motifs: (c.motifs ?? []).map((m) => ({ name: m.name, ...where(m.track, m.clip), ...(m.description ? { description: m.description } : {}) })),
        notes: (c.notes ?? []).slice(-keep).map((n) => ({ by: n.by, kind: n.kind, text: n.text, ...(n.why ? { why: n.why } : {}), ...(n.about ? { about: n.about } : {}) })),
        variants: (c.variants ?? []).map((v) => v.name),
      };
    },
  },
  {
    name: 'sections',
    description: 'Named sections of the song (Intro, Verse, Drop…), laid end to end on the timeline, with an intended energy 0..1. list. set (sections: [{name, bars, energy?, description?}], start_bar default 1): replaces the list (it moves nothing on the timeline). edit (section, name?, energy?, description?, bars?: changing bars inserts or removes bars at the section\'s end across every track). insert_bars (bar, bars): silence across every track: regions, automation, tempo points, markers, loop and later sections all move later. remove_bars (bar, bars): the reverse. duplicate (section, name?, to_bar? default right after it): copies its regions and automation into new bars (later material moves on); the copy is a new section. remove (section): removes its bars. move_to (section, to_bar): moves the section\'s material (copy then remove). Fills, builds and drops: write the clip, then place it relative to a section\'s start_bar with timeline place_clip; automation curves (automation action curve) take a section too.',
    inputSchema: obj({
      action: enumOf(SECTION_ACTIONS), sections: { type: 'array', maxItems: 64, items: obj({ name: { type: 'string', maxLength: 40 }, bars: { type: 'number', exclusiveMinimum: 0, maximum: 256 }, energy: { type: 'number', minimum: 0, maximum: 1 }, description: { type: 'string', maxLength: 400 } }, ['name', 'bars']) },
      start_bar: BAR, section: { type: 'string' }, name: { type: 'string', maxLength: 40 }, energy: { type: 'number', minimum: 0, maximum: 1 }, description: { type: 'string', maxLength: 400 },
      bars: { type: 'number', exclusiveMinimum: 0, maximum: 256 }, bar: BAR, to_bar: BAR,
    }, ['action']),
    run(store, a) {
      const act = oneOf(a.action, SECTION_ACTIONS, 'action');
      const barsIn = (at: number, v: unknown) => spanTicks(at, numIn(v, 1 / 16, 256, 'bars'));
      const edit = (fn: (p: Project) => Project, label: string) => store.edit(fn, { label, devices: false });
      switch (act) {
        case 'list': break;
        case 'set': {
          if (!Array.isArray(a.sections)) throw new ToolError('sections must be a list of {name, bars, energy?, description?}');
          const list = a.sections.map((s: Record<string, unknown>, i: number) => ({
            name: str(s?.name, `sections[${i}].name`, 40).trim(), bars: numIn(s?.bars, 1 / 16, 256, `sections[${i}].bars`),
            ...(s?.energy !== undefined ? { energy: numIn(s.energy, 0, 1, `sections[${i}].energy`) } : {}),
            ...(typeof s?.description === 'string' ? { description: s.description } : {}),
          }));
          const names = list.map((s) => s.name.toLowerCase());
          if (new Set(names).size !== names.length) throw new ToolError('section names must be different (call the second one "Verse 2")');
          const start = opt(a.start_bar, (v) => barTicks(v, 'start_bar')) ?? 0;
          store.editContext((c) => ({ ...c, sections: layoutSections(c.sections, list, start, songMeter()) }), 'sections');
          break;
        }
        case 'edit': {
          const s = sectionByName(store.project, a.section);
          const name = opt(a.name, (v) => str(v, 'name', 40).trim());
          if (name && (contextOf(store.project).sections ?? []).some((x) => x !== s && x.name.toLowerCase() === name.toLowerCase())) throw new ToolError(`there is already a section "${name}"`);
          const len = opt(a.bars, (v) => barsIn(s.startTick, v));
          if (len !== undefined && len !== s.lengthTicks) {
            const end = s.startTick + s.lengthTicks;
            edit((p) => (len > s.lengthTicks ? insertTime(p, end, len - s.lengthTicks) : removeTime(p, s.startTick + len, s.lengthTicks - len)), `${s.name} ${bars(s.startTick, len)} bars`);
          }
          store.editContext((c) => ({
            ...c, sections: (c.sections ?? []).map((x) => (x.id === s.id ? {
              ...x, ...(name ? { name } : {}), ...(len !== undefined ? { lengthTicks: len } : {}), ...(a.energy !== undefined ? { energy: numIn(a.energy, 0, 1, 'energy') } : {}), ...(typeof a.description === 'string' ? { description: a.description } : {}),
            } : x)),
          }), `section ${s.name}`);
          break;
        }
        case 'insert_bars': { const at = barTicks(a.bar, 'bar'); const n = barsIn(at, a.bars); edit((p) => insertTime(p, at, n), `insert ${bars(at, n)} bars at ${toBar(at)}`); break; }
        case 'remove_bars': { const at = barTicks(a.bar, 'bar'); const n = barsIn(at, a.bars); edit((p) => removeTime(p, at, n), `remove ${bars(at, n)} bars at ${toBar(at)}`); break; }
        case 'duplicate': {
          const s = sectionByName(store.project, a.section);
          const to = opt(a.to_bar, (v) => barTicks(v, 'to_bar')) ?? s.startTick + s.lengthTicks;
          const existing = new Set((contextOf(store.project).sections ?? []).map((x) => x.name.toLowerCase()));
          let name = opt(a.name, (v) => str(v, 'name', 40).trim()) ?? `${s.name} 2`;
          for (let k = 3; existing.has(name.toLowerCase()); k++) name = `${s.name} ${k}`;
          edit((p) => copyTime(p, s.startTick, s.lengthTicks, to, true), `duplicate ${s.name}`);
          store.editContext((c) => {
            // insertTime stretched a section that holds `to` and moved later ones: the copy sits in the gap it made.
            const others = (c.sections ?? []).map((x) => (x.startTick < to && x.startTick + x.lengthTicks > to ? { ...x, lengthTicks: x.lengthTicks - s.lengthTicks } : x));
            const copy: Section = { ...s, id: newId('sec'), name, startTick: to };
            return { ...c, sections: [...others, copy].sort((x, y) => x.startTick - y.startTick) };
          }, `section ${name}`);
          break;
        }
        case 'remove': {
          const s = sectionByName(store.project, a.section);
          edit((p) => removeTime(p, s.startTick, s.lengthTicks), `remove ${s.name}`);
          break;
        }
        case 'move_to': {
          const s = sectionByName(store.project, a.section);
          const to = barTicks(a.to_bar, 'to_bar');
          if (to > s.startTick && to < s.startTick + s.lengthTicks) throw new ToolError('to_bar is inside the section itself');
          edit((p) => {
            const copied = copyTime(p, s.startTick, s.lengthTicks, to, true);
            const from = to <= s.startTick ? s.startTick + s.lengthTicks : s.startTick;
            return removeTime(copied, from, s.lengthTicks);
          }, `move ${s.name}`);
          store.editContext((c) => {
            const final = to <= s.startTick ? to : to - s.lengthTicks;
            return { ...c, sections: [...(c.sections ?? []).filter((x) => x.id !== s.id && x.name !== s.name), { ...s, startTick: final }].sort((x, y) => x.startTick - y.startTick) };
          }, `move ${s.name}`);
          break;
        }
      }
      const list = contextOf(store.project).sections ?? [];
      return { ...(act === 'list' ? {} : { ok: true }), sections: list.map(sectionOut) };
    },
  },
  {
    name: 'variant',
    description: 'Saved alternative versions of the whole project, to try ideas side by side (darker bass / syncopated bass / melodic bass) and keep only what wins. save (name, note?): snapshot the project as it is now. list: each with what differs from now. diff (variant): what differs, in detail. restore (variant): the project becomes that variant (one undo step; the brief, notes and variants stay). adopt (variant, what: track | clip | module | mix | arrangement | tempo; track, slot, chain as needed): bring just that part over from the variant. delete (variant). To hear them against each other, compare_audio with variants: […] renders the same bars of each and matches their loudness. A typical loop: save "A", change, save "B", compare, restore or adopt the winner, note the decision in brief.',
    inputSchema: obj({
      action: enumOf(VARIANT_ACTIONS), variant: { type: 'string' }, name: { type: 'string', maxLength: 40 }, note: { type: 'string', maxLength: 400 },
      what: enumOf(ADOPT), track: T, slot: { type: 'integer', minimum: 1, maximum: SCENES }, chain: { type: 'integer', minimum: 0, maximum: MAX_CHAIN },
    }, ['action']),
    run(store, a) {
      const act = oneOf(a.action, VARIANT_ACTIONS, 'action');
      const p = store.project;
      const list = () => (contextOf(store.project).variants ?? []);
      switch (act) {
        case 'save': {
          const name = str(a.name, 'name', 40).trim();
          const keep = list().filter((v) => v.name.toLowerCase() !== name.toLowerCase());
          if (keep.length >= MAX_VARIANTS) throw new ToolError(`at most ${MAX_VARIANTS} variants: delete one first`);
          const v: Variant = { id: newId('var'), name, at: Date.now(), by: 'agent', ...(typeof a.note === 'string' && a.note.trim() ? { note: a.note } : {}), project: withoutContext(p) };
          store.editContext((c) => ({ ...c, variants: [...keep, v] }), `save variant ${name}`);
          return { ok: true, saved: name, variants: list().map((x) => x.name) };
        }
        case 'list':
          return { variants: list().map((v) => ({ name: v.name, by: v.by, ...(v.note ? { note: v.note } : {}), minutes_ago: Math.round((Date.now() - v.at) / 60000), differs_from_now: projectDiff(withoutContext(p), v.project).slice(0, 6) })) };
        case 'diff': {
          const v = variantByName(p, a.variant);
          const d = projectDiff(withoutContext(p), v.project);
          return { variant: v.name, same: d.length === 0, differences: d };
        }
        case 'delete': {
          const v = variantByName(p, a.variant);
          store.editContext((c) => ({ ...c, variants: (c.variants ?? []).filter((x) => x.id !== v.id) }), `delete variant ${v.name}`);
          return { ok: true, variants: list().map((x) => x.name) };
        }
        case 'restore': {
          const v = variantByName(p, a.variant);
          store.swapProject((cur) => ({ ...v.project, ...(cur.context ? { context: cur.context } : {}) }), { label: `restore variant ${v.name}` });
          return { ok: true, restored: v.name };
        }
        case 'adopt': {
          const v = variantByName(p, a.variant);
          const what = oneOf(a.what, ADOPT, 'what');
          const from = v.project;
          let next: Project;
          let label = `adopt ${what} from ${v.name}`;
          if (what === 'track' || what === 'clip' || what === 'module' || what === 'mix') {
            const ti = track0(a.track);
            const src = from.tracks[ti]!, dst = p.tracks[ti]!;
            let track = dst;
            if (what === 'track') track = { ...src, id: dst.id };
            else if (what === 'mix') track = { ...dst, volume: src.volume, pan: src.pan, mute: src.mute, solo: src.solo, ...(src.sends ? { sends: src.sends } : {}) };
            else if (what === 'clip') {
              const s = intIn(a.slot, 1, SCENES, 'slot') - 1;
              track = { ...dst, slots: dst.slots.map((c, j) => (j === s ? src.slots[s] ?? null : c)) };
              label = `adopt clip ${s + 1} of track ${ti + 1} from ${v.name}`;
            } else {
              const ch = intIn(a.chain, 0, MAX_CHAIN, 'chain');
              if (ch === 0) track = { ...dst, instrument: src.instrument };
              else {
                const fx = [...dst.effects];
                const m = src.effects[ch - 1];
                if (m) fx[ch - 1] = m; else fx.splice(ch - 1, 1);
                track = { ...dst, effects: fx.filter(Boolean) };
              }
            }
            next = { ...p, tracks: p.tracks.map((t, j) => (j === ti ? track : t)) };
          } else if (what === 'arrangement') {
            next = { ...p, ...(from.arrangement ? { arrangement: from.arrangement } : {}) };
          } else {
            next = { ...p, bpm: from.bpm, swing: from.swing, ...(p.arrangement ? { arrangement: { ...p.arrangement, ...(from.arrangement?.tempo ? { tempo: from.arrangement.tempo } : {}) } } : {}) };
          }
          store.swapProject(() => next, { label });
          return { ok: true, adopted: what, from: v.name, now_differs: projectDiff(withoutContext(store.project), from).slice(0, 6) };
        }
      }
    },
  },
];

/** Exported for the automation tool's `section` argument: a section's start and length in ticks. */
export function sectionSpan(p: Project, name: unknown): { startTick: number; endTick: number } {
  const s = sectionByName(p, name);
  return { startTick: s.startTick, endTick: s.startTick + s.lengthTicks };
}

