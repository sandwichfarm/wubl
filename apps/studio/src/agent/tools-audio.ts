/**
 * Audio tools (issue #25): import, list and delete samples, slice and stretch audio clips, arm and record takes.
 * `clip` action `audio` and `track` action `bounce` (tools-studio.ts) call the helpers here.
 * Sample bytes go straight to the sample store: never into the project, the history or a tool result.
 * Only types come from the store, so the tests run these against a stand-in.
 */
import { SAMPLE_RATE, SCENES, TICKS_PER_BAR, MAX_TRACKS, type Clip } from '@wubl/engine';
import type { Store } from '../state.svelte.ts';
import type { Keymap } from '@wubl/engine';
import type { Traits } from '../analysis/sample.ts';
import { noteName } from '../analysis/audio.ts';
import { categoryOf, searchSamples, type Hit, type SampleQuery, type Span } from '../sample-search.ts';
import type { EditOps } from '../sample-edit.ts';
import { beats, bool, intIn, numIn, obj, oneOf, opt, slot0, str, ToolError, track0, type AgentTool } from './args.ts';

const T = { type: 'integer', minimum: 1, maximum: MAX_TRACKS };
const S = { type: 'integer', minimum: 1, maximum: SCENES };
const enumOf = (xs: readonly string[]) => ({ type: 'string', enum: xs });

/** The parts of the store these tools use. */
export type AudioStore = Pick<Store, 'project' | 'track' | 'scene' | 'samples' | 'sampleUsage' | 'armed' | 'take' | 'studio' | 'audioWork'
  | 'importSampleBytes' | 'placeSample' | 'deleteSample' | 'setAudio' | 'sliceClip' | 'stretchClip' | 'stretchStatus'
  | 'toggleArm' | 'armLive' | 'recordTake' | 'stopTake' | 'bounce'
  | 'editSample' | 'tidyClip' | 'describeSample' | 'setKeymap' | 'mapSamples'>;

const SAMPLE_ACTIONS = ['import', 'list', 'delete', 'slice', 'stretch', 'search', 'info', 'describe', 'edit', 'tidy', 'map'] as const;
const MAP_LAYOUTS = ['pitched', 'kit', 'single', 'clear', 'zones'] as const;
const FILTER_SPANS = ['duration_ms', 'fundamental_hz', 'root', 'bpm', 'brightness', 'transient', 'tonal', 'noise_floor'] as const;
const SLICE_MODES = ['transients', '1/4', '1/8', '1/16', 'off'] as const;
const RECORD_ACTIONS = ['arm', 'disarm', 'start', 'stop'] as const;
const BOUNCE_WHAT = ['clip', 'scene', 'loop'] as const;
/** Largest base64 payload: under the desktop MCP endpoint's 16 MB body cap. Bigger files go by URL. */
export const MAX_BASE64 = 15 * 1024 * 1024;
const MAX_FETCH = 128 * 1024 * 1024;

const secs = (frames: number) => Math.round((frames / SAMPLE_RATE) * 1000) / 1000;
const mb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 10) / 10;
type Fail = { readonly ok: false; readonly reason: string };
const failed = (r: Fail) => ({ ok: false, reason: r.reason });

/** Decode base64 (plain, URL-safe, or a data: URL) to bytes. */
export function fromBase64(v: unknown): ArrayBuffer {
  const s = str(v, 'data', MAX_BASE64 + 256).replace(/^data:[^,]*;base64,/, '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 === 1) throw new ToolError('data must be the file\'s bytes as base64');
  const bin = atob(s.padEnd(Math.ceil(s.length / 4) * 4, '='));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

async function fetchBytes(v: unknown): Promise<{ bytes: ArrayBuffer; name: string }> {
  const raw = str(v, 'url', 4096).trim();
  let url: URL;
  try { url = new URL(raw); } catch { throw new ToolError('url must be an absolute http(s) URL'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ToolError('url must be an absolute http(s) URL');
  let res: Response;
  try { res = await fetch(url); } catch (e) { throw new ToolError(`could not fetch ${url.host}: ${e instanceof Error ? e.message : String(e)} (the server may not let this page read it: CORS)`); }
  if (!res.ok) throw new ToolError(`fetching the url answered HTTP ${res.status}`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_FETCH) throw new ToolError('that file is too big (over 128 MB)');
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > MAX_FETCH) throw new ToolError('that file is too big (over 128 MB)');
  const name = decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) ?? '') || 'sample';
  return { bytes, name };
}

/** A stored sample by its id (sha256:…), a unique start of the hex, or its name. */
export function resolveSample(store: AudioStore, v: unknown): string {
  const q = str(v, 'sample', 200).trim();
  if (/^sha256:[0-9a-f]{64}$/.test(q)) return q;
  const hex = q.replace(/^sha256:/, '').toLowerCase();
  const list = store.samples;
  const byId = /^[0-9a-f]{6,64}$/.test(hex) ? list.filter((s) => s.id.slice(7).startsWith(hex)) : [];
  const byName = list.filter((s) => s.name.toLowerCase() === q.toLowerCase());
  const hits = byId.length ? byId : byName;
  if (hits.length === 1) return hits[0]!.id;
  if (hits.length > 1) throw new ToolError(`"${q}" matches ${hits.length} samples: pass the id (sample list)`);
  throw new ToolError(`no sample "${q}": call sample with action list`);
}

function usedBy(store: AudioStore, id: string): ({ track: number; slot: number } | { track: number; keymap: true })[] {
  return store.project.tracks.flatMap((t, i) => [
    ...t.slots.flatMap((c, s) => (c?.audio && (c.audio.sample === id || c.audio.stretched?.sample === id) ? [{ track: i + 1, slot: s + 1 }] : [])),
    ...(t.instrument?.keymap?.zones.some((z) => z.sample === id) ? [{ track: i + 1, keymap: true as const }] : []),
  ]);
}

const where = (u: ReturnType<typeof usedBy>[number]) => ('slot' in u ? `track ${u.track} slot ${u.slot}` : `the keymap on track ${u.track}`);

/** A sample's traits as the agent sees them (no vector, rounded). */
export function traitsOut(t: Traits | undefined) {
  if (!t) return null;
  const { vector: _v, version: _n, bands, ...rest } = t;
  return { ...rest, bands };
}

/** How to read a hit's numbers; sent with every search so a threshold can be set without guessing. */
const SEARCH_SCALE = 'relevance 0..1 = score / the most this query can score (1: everything asked matched; compare across queries, e.g. keep ≥ 0.5). score: raw points for ranking within this query (category 3, kind 1.5, character word up to 1, note up to 2, other word 2, like up to 4).';

/** One search hit, compact. */
function hitOut(h: Hit) {
  const t = h.info.traits;
  return {
    sample: h.info.id, name: h.info.name, relevance: h.relevance, score: h.score, why: h.why, ...(h.distance !== undefined ? { distance: h.distance } : {}),
    seconds: Math.round(h.info.seconds * 1000) / 1000, category: categoryOf(h.info), kind: t?.kind ?? null,
    root_note: t?.root_note ?? null, fundamental_hz: t?.fundamental_hz ?? null, bpm: t?.bpm ?? null, ...(t?.bpm ? { bpm_confidence: t.bpm_confidence } : {}), key: t?.key ?? null,
    character: t?.character ?? [], license: h.info.about?.license ?? null,
  };
}

function spanOf(v: unknown, name: string): Span {
  if (!Array.isArray(v) || v.length !== 2) throw new ToolError(`filters.${name} is [min, max] (either may be null)`);
  const f = (x: unknown) => (x === null ? null : numIn(x, -1e6, 1e6, `filters.${name}`));
  return [f(v[0]), f(v[1])];
}

function queryOf(store: AudioStore, a: Record<string, unknown>): SampleQuery {
  const f = (a.filters ?? {}) as Record<string, unknown>;
  if (typeof f !== 'object' || Array.isArray(f)) throw new ToolError('filters must be an object');
  const filters: Record<string, unknown> = {};
  for (const k of FILTER_SPANS) if (f[k] !== undefined) filters[k] = spanOf(f[k], k);
  if (f.category !== undefined) filters.category = Array.isArray(f.category) ? f.category.map((c) => str(c, 'filters.category', 40)) : str(f.category, 'filters.category', 40);
  for (const k of ['kind', 'key', 'license'] as const) if (f[k] !== undefined) filters[k] = str(f[k], `filters.${k}`, 60);
  if (f.tags !== undefined) { if (!Array.isArray(f.tags)) throw new ToolError('filters.tags is a list'); filters.tags = f.tags.map((x) => str(x, 'filters.tags', 40)); }
  const unknown = Object.keys(f).filter((k) => !(FILTER_SPANS as readonly string[]).includes(k) && !['category', 'kind', 'key', 'license', 'tags'].includes(k));
  if (unknown.length) throw new ToolError(`unknown filter ${unknown.join(', ')}: ${[...FILTER_SPANS, 'category', 'kind', 'key', 'license', 'tags'].join(', ')}`);
  return {
    ...(a.query !== undefined ? { query: str(a.query, 'query', 300) } : {}),
    filters: filters as SampleQuery['filters'],
    ...(a.like !== undefined ? { like: resolveSample(store, a.like) } : {}),
    limit: opt(a.limit, (v) => intIn(v, 1, 50, 'limit')) ?? 8,
  };
}

function editOpsOf(v: unknown): EditOps {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ToolError('ops is an object: trim_silence, snap, start_seconds, length_seconds, fade_in_ms, fade_out_ms, fade_curve, normalize_db, pitch_semis, reverse');
  const o = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ['trim_silence', 'snap', 'reverse'] as const) if (o[k] !== undefined) out[k] = bool(o[k], `ops.${k}`);
  if (o.start_seconds !== undefined) out.start_seconds = numIn(o.start_seconds, 0, 600, 'ops.start_seconds');
  if (o.length_seconds !== undefined) out.length_seconds = numIn(o.length_seconds, 0.001, 600, 'ops.length_seconds');
  if (o.fade_in_ms !== undefined) out.fade_in_ms = numIn(o.fade_in_ms, 0, 60000, 'ops.fade_in_ms');
  if (o.fade_out_ms !== undefined) out.fade_out_ms = numIn(o.fade_out_ms, 0, 60000, 'ops.fade_out_ms');
  if (o.fade_curve !== undefined) out.fade_curve = oneOf(o.fade_curve, ['linear', 'smooth'] as const, 'ops.fade_curve');
  if (o.normalize_db !== undefined) out.normalize_db = numIn(o.normalize_db, -60, 0, 'ops.normalize_db');
  if (o.pitch_semis !== undefined) out.pitch_semis = numIn(o.pitch_semis, -24, 24, 'ops.pitch_semis');
  if (!Object.keys(out).length) throw new ToolError('ops is empty');
  return out as EditOps;
}

function zonesOf(store: AudioStore, v: unknown): Keymap['zones'] {
  if (!Array.isArray(v) || !v.length) throw new ToolError('zones is a list of { sample, root, lo, hi, vlo?, vhi?, tune?, gain_db?, start_seconds?, length_seconds?, reverse? }');
  return v.map((z, i) => {
    if (!z || typeof z !== 'object') throw new ToolError(`zones[${i}] must be an object`);
    const o = z as Record<string, unknown>;
    const sample = resolveSample(store, o.sample);
    const total = store.audioWork.info(sample)?.frames ?? 1;
    const start = Math.round((opt(o.start_seconds, (x) => numIn(x, 0, 600, `zones[${i}].start_seconds`)) ?? 0) * SAMPLE_RATE);
    const len = opt(o.length_seconds, (x) => numIn(x, 0.001, 600, `zones[${i}].length_seconds`));
    return {
      sample, frames: len !== undefined ? Math.round(len * SAMPLE_RATE) : Math.max(1, total - start), ...(start ? { start } : {}),
      root: intIn(o.root, 0, 127, `zones[${i}].root`), lo: intIn(o.lo, 0, 127, `zones[${i}].lo`), hi: intIn(o.hi, 0, 127, `zones[${i}].hi`),
      ...(o.vlo !== undefined ? { vlo: numIn(o.vlo, 0, 1, `zones[${i}].vlo`) } : {}), ...(o.vhi !== undefined ? { vhi: numIn(o.vhi, 0, 1, `zones[${i}].vhi`) } : {}),
      ...(o.tune !== undefined ? { tune: numIn(o.tune, -100, 100, `zones[${i}].tune`) } : {}), ...(o.gain_db !== undefined ? { gain: numIn(o.gain_db, -70, 24, `zones[${i}].gain_db`) } : {}),
      ...(o.reverse !== undefined ? { reverse: bool(o.reverse, `zones[${i}].reverse`) } : {}),
    };
  });
}

/** A keymap as the agent sees it: zones with names, notes and seconds. */
export function keymapOut(store: AudioStore, k: Keymap | undefined) {
  if (!k) return null;
  return {
    ...(k.rr ? { rr: k.rr } : {}),
    zones: k.zones.map((z) => ({
      sample: z.sample, name: store.audioWork.info(z.sample)?.name ?? null, root: noteName(z.root), keys: `${noteName(z.lo)}–${noteName(z.hi)}`,
      ...(z.vlo !== undefined || z.vhi !== undefined ? { velocity: [z.vlo ?? 0, z.vhi ?? 1] } : {}), ...(z.tune ? { tune: z.tune } : {}), ...(z.gain ? { gain_db: z.gain } : {}),
      seconds: secs(z.frames),
    })),
  };
}

function audioClipAt(store: AudioStore, track: number, slot: number): Clip {
  const c = store.project.tracks[track]!.slots[slot];
  if (!c) throw new ToolError(`track ${track + 1} slot ${slot + 1} is empty`);
  if (!c.audio) throw new ToolError(`track ${track + 1} slot ${slot + 1} is not an audio clip`);
  return c;
}

/** An audio clip as the agent sees it. */
export function audioOut(store: AudioStore, c: Clip) {
  const a = c.audio!;
  return {
    clip: c.name, bars: c.lengthTicks / TICKS_PER_BAR,
    sample: a.sample, sample_name: store.audioWork.info(a.sample)?.name ?? null,
    start_seconds: secs(a.start), length_seconds: secs(a.frames), gain_db: a.gain, reverse: !!a.reverse,
    bpm: a.bpm, warp: !!a.warp, stretch: store.stretchStatus(c), slices: a.slices?.length ?? 0,
  };
}

const notesOut = (c: Clip) => c.notes.map((n) => ({ start: beats(n.tick), length: beats(n.dur), pitch: n.pitch, velocity: n.vel }));

/** `clip` action `audio`: put a stored sample in the slot and/or change the audio clip there. */
export async function clipAudio(store: AudioStore, track: number, slot: number, a: Record<string, unknown>) {
  const sample = opt(a.sample, (v) => resolveSample(store, v));
  const patch: { start?: number; frames?: number; gain?: number; reverse?: boolean; bpm?: number; warp?: boolean } = {};
  const start = opt(a.start_seconds, (v) => numIn(v, 0, 600, 'start_seconds'));
  const length = opt(a.length_seconds, (v) => numIn(v, 0.001, 600, 'length_seconds'));
  if (start !== undefined) patch.start = Math.round(start * SAMPLE_RATE);
  if (length !== undefined) patch.frames = Math.max(1, Math.round(length * SAMPLE_RATE));
  const gain = opt(a.gain_db, (v) => numIn(v, -70, 24, 'gain_db'));
  if (gain !== undefined) patch.gain = gain;
  const reverse = opt(a.reverse, (v) => bool(v, 'reverse'));
  if (reverse !== undefined) patch.reverse = reverse;
  const bpm = opt(a.bpm, (v) => numIn(v, 20, 999, 'bpm'));
  if (bpm !== undefined) patch.bpm = bpm;
  const warp = opt(a.warp, (v) => bool(v, 'warp'));
  if (warp !== undefined) patch.warp = warp;
  if (sample === undefined && !Object.keys(patch).length) throw new ToolError('pass sample (to put one in the slot) or something to change: start_seconds, length_seconds, gain_db, reverse, bpm, warp');

  let placed: { sampler: 'keep' | 'add' | 'replace' } | null = null;
  if (sample !== undefined) {
    const r = await store.placeSample(sample, track, slot);
    if (!r.ok) return failed(r);
    track = r.track; slot = r.slot; placed = { sampler: r.sampler };
  }
  const c = audioClipAt(store, track, slot);
  if (Object.keys(patch).length) {
    const total = store.audioWork.info(c.audio!.sample)?.frames;
    if (total !== undefined && patch.start !== undefined && patch.start >= total) throw new ToolError(`start_seconds is past the sample's end (${secs(total)} s)`);
    const r = store.setAudio(track, slot, patch);
    if (!r.ok) return failed(r);
  }
  const now = store.project.tracks[track]!.slots[slot]!;
  return { ok: true, track: track + 1, slot: slot + 1, ...(placed ? { sampler: placed.sampler, sampler_added: placed.sampler !== 'keep' } : {}), ...audioOut(store, now) };
}

/** `track` action `bounce`: render a clip, scene row or the timeline loop into a new audio clip. */
export async function trackBounce(store: AudioStore, a: Record<string, unknown>) {
  const what = oneOf(a.what ?? 'clip', BOUNCE_WHAT, 'what');
  const all = opt(a.all_tracks, (v) => bool(v, 'all_tracks')) ?? false;
  const track = what === 'clip' || !all ? track0(a.track) : undefined;
  const slot = what === 'clip' ? slot0(a.slot) : undefined;
  if (what === 'clip' && !store.project.tracks[track!]!.slots[slot!]) throw new ToolError(`track ${track! + 1} slot ${slot! + 1} is empty`);
  const row = what === 'scene' ? opt(a.scene, (v) => intIn(v, 1, SCENES, 'scene') - 1) : undefined;
  const tap = opt(a.tap, (v) => oneOf(v, ['post-fx', 'post-fader'] as const, 'tap'));
  const tail = opt(a.tail_seconds, (v) => numIn(v, 0, 30, 'tail_seconds'));
  if ((a.into_track == null) !== (a.into_slot == null)) throw new ToolError('into_track and into_slot go together');
  const into = a.into_track != null ? { track: track0(a.into_track), slot: slot0(a.into_slot) } : undefined;
  if (into && store.project.tracks[into.track]!.slots[into.slot]) throw new ToolError(`track ${into.track + 1} slot ${into.slot + 1} is not empty`);
  const r = await store.bounce({ what, ...(track !== undefined ? { track } : {}), ...(slot !== undefined ? { slot } : {}), ...(row !== undefined ? { row } : {}), ...(tap ? { tap } : {}), ...(tail !== undefined ? { tail } : {}), ...(into ? { into } : {}) });
  if (!r.ok) return failed(r);
  const c = store.project.tracks[r.track]!.slots[r.slot]!;
  return { ok: true, track: r.track + 1, slot: r.slot + 1, seconds: Math.round(r.seconds * 1000) / 1000, sampler: r.sampler, sampler_added: r.sampler !== 'keep', ...audioOut(store, c) };
}

export const AUDIO_TOOLS: readonly AgentTool[] = [
  {
    name: 'sample',
    description: 'Audio samples, stored once in this browser by content hash (never in the project file). import: data (the file\'s bytes as base64: WAV, AIFF, FLAC, MP3, OGG; up to ~11 MB, use url for bigger) or url (http(s), fetched by the page, so the server must allow CORS), name, optional track + slot (default: the selection); it makes an audio clip there and adds the sampler instrument if the track has none. list: stored samples, what uses them, MB used. delete (sample: id, hex prefix or name): refused while a clip or keymap uses it. '
      + 'search: query (words: categories kick snare clap hat cymbal perc tom bass lead keys pad vocal fx drum-loop music-loop texture; character warm bright dark dusty punchy soft short long tonal noisy wide mono sub airy clean; loop / one-shot; notes like A1; any other word is matched in names and tags), filters { duration_ms, fundamental_hz, root (MIDI), bpm, brightness, transient, tonal, noise_floor: [min, max] (null = open); category; kind; key; license ("commercial-use" = own, cc0, cc-by, cc-by-sa, royalty-free); tags }, like (a sample: rank by sound similarity), limit; every sample is measured on import (pitch by YIN, transients, brightness, noise floor, key and tempo for loops; category is a guess with a confidence). In the traits: attack_ms is the rise of the first sound (−20 dB of its own peak to the peak; for a loop, the first hit), peak_ms the time from where it starts sounding to its loudest point, bpm_confidence 0..1 how much the onsets agree on bpm (half and double tempo look alike). Search hits carry relevance 0..1 (score over the most the query can score; comparable across queries). info (sample): every measurement plus tags and licence. describe (sample; tags, license, attribution, source, category, name): what people know, never guessed. '
      + 'edit (sample, ops { trim_silence, snap (zero crossings), start_seconds, length_seconds, fade_in_ms, fade_out_ms, fade_curve linear|smooth, normalize_db, pitch_semis (keeps the length), reverse }, name; track + slot: switch that audio clip to the result): stores an edited copy, the source stays. tidy (track, slot; trim_silence, snap: default both): moves an audio clip\'s region off silence and onto zero crossings, no copy. '
      + 'map (track; layout pitched: samples laid out by detected root, key ranges split between roots, samples at one root become velocity layers by loudness (more than layer_db apart, default 3) or round-robin alternatives; kit: one key each from base (default 36); single: one sample over every key from root; zones: your own [{ sample, root, lo, hi, vlo?, vhi? (velocity 0..1), tune? (cents), gain_db?, start_seconds?, length_seconds? }] with rr cycle|random; clear; add: keep the zones already there; replace: swap a non-sampler instrument for the sampler): multisampling for note clips, timeline regions and the keyboard on that track. The sampler\'s MODE GRAIN plays any of these as grains (params grain, density, scan, speed, spray, jitter, spread). '
      + 'slice (track, slot; mode transients, 1/4, 1/8, 1/16 or off, or count 2–64; snap: cut at zero crossings): writes the slices as notes (note 36 + i plays slice i). stretch (track, slot): WARP on and renders the time-stretch to the song tempo. Clip trim, gain, reverse, source bpm and warp are clip action audio; bouncing is track action bounce (then map layout single to play the bounce across the keys).',
    inputSchema: obj({
      action: enumOf(SAMPLE_ACTIONS), data: { type: 'string' }, url: { type: 'string' }, name: { type: 'string', maxLength: 80 }, sample: { type: 'string' },
      track: T, slot: S, mode: enumOf(SLICE_MODES), count: { type: 'integer', minimum: 2, maximum: 64 }, snap: { type: 'boolean' }, trim_silence: { type: 'boolean' },
      query: { type: 'string' }, filters: { type: 'object' }, like: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 },
      tags: { type: 'array', items: { type: 'string' } }, license: { type: 'string' }, attribution: { type: 'string' }, source: { type: 'string' }, category: { type: 'string' },
      ops: { type: 'object' }, layout: enumOf(MAP_LAYOUTS), samples: { type: 'array', items: { type: 'string' } }, zones: { type: 'array', items: { type: 'object' } },
      rr: enumOf(['cycle', 'random']), base: { type: 'integer', minimum: 0, maximum: 127 }, root: { type: 'integer', minimum: 0, maximum: 127 }, layer_db: { type: 'number' }, layers: { type: 'boolean' },
      add: { type: 'boolean' }, replace: { type: 'boolean' },
    }, ['action']),
    async run(store, a) {
      const act = oneOf(a.action, SAMPLE_ACTIONS, 'action');
      switch (act) {
        case 'import': {
          if ((a.data == null) === (a.url == null)) throw new ToolError('pass either data (base64) or url');
          // No slot named: the first empty slot (selected one first) on the track, so repeated imports never overwrite each other.
          const tr = opt(a.track, track0) ?? store.track;
          const slots = store.project.tracks[tr]!.slots;
          const free = [store.scene, ...slots.keys()].find((i) => !slots[i]);
          const target = a.slot != null ? { track: tr, slot: slot0(a.slot) } : a.track != null || free !== undefined ? { track: tr, slot: free ?? store.scene } : undefined;
          const got = a.url != null ? await fetchBytes(a.url) : { bytes: fromBase64(a.data), name: 'sample' };
          const name = opt(a.name, (v) => str(v, 'name', 80).trim()) ?? got.name;
          const r = await store.importSampleBytes(got.bytes, name, target);
          if (!r.ok) return failed(r);
          const c = store.project.tracks[r.track]!.slots[r.slot]!;
          return { ok: true, track: r.track + 1, slot: r.slot + 1, sampler: r.sampler, sampler_added: r.sampler !== 'keep', seconds: secs(store.audioWork.info(r.sample)?.frames ?? c.audio!.frames), ...audioOut(store, c) };
        }
        case 'list':
          return {
            samples: store.samples.map((s) => ({ sample: s.id, name: s.name, seconds: Math.round(s.seconds * 1000) / 1000, mb: mb(s.bytes), ...(categoryOf(s) ? { category: categoryOf(s) } : {}), ...(s.traits?.root_note ? { root: s.traits.root_note } : {}), used_by: usedBy(store, s.id) })),
            used_mb: mb(store.sampleUsage.used), budget_mb: mb(store.sampleUsage.budget),
          };
        case 'delete': {
          const id = resolveSample(store, a.sample);
          const users = usedBy(store, id);
          if (users.length) return { ok: false, reason: `in use by ${users.map(where).join(', ')}: delete or change those clips first` };
          const r = await store.deleteSample(id);
          return r.ok ? { ok: true, deleted: id } : failed(r);
        }
        case 'slice': {
          const track = track0(a.track), slot = slot0(a.slot);
          audioClipAt(store, track, slot);
          if (a.mode != null && a.count != null) throw new ToolError('pass mode or count, not both');
          const mode = a.count != null ? intIn(a.count, 2, 64, 'count') : oneOf(a.mode ?? 'transients', SLICE_MODES, 'mode');
          const r = await store.sliceClip(track, slot, mode, opt(a.snap, (v) => bool(v, 'snap')) ?? false);
          if (!r.ok) return failed(r);
          const c = store.project.tracks[track]!.slots[slot]!;
          return { ok: true, track: track + 1, slot: slot + 1, slices: r.slices, bars: c.lengthTicks / TICKS_PER_BAR, notes: notesOut(c) };
        }
        case 'search': {
          const q = queryOf(store, a);
          await store.audioWork.measureMissing();
          const hits = searchSamples(store.samples, q);
          const unmeasured = store.samples.filter((x) => !x.traits).length;
          return { results: hits.map(hitOut), scale: SEARCH_SCALE, of: store.samples.length, ...(unmeasured ? { unmeasured } : {}), ...(hits.length ? {} : { hint: 'nothing matched: loosen the filters, or import samples (sample import)' }) };
        }
        case 'info': {
          const id = resolveSample(store, a.sample);
          const traits = await store.audioWork.traits(id);
          const info = store.audioWork.info(id);
          return { sample: id, name: info?.name ?? null, seconds: info ? secs(info.frames) : null, traits: traitsOut(traits ?? undefined), about: info?.about ?? null, ...(info?.editOf ? { edit_of: info.editOf } : {}), ...(info?.generated ? { generated: info.generated } : {}), used_by: usedBy(store, id) };
        }
        case 'describe': {
          const id = resolveSample(store, a.sample);
          const have = store.audioWork.info(id)?.about ?? {};
          const about = {
            ...have,
            ...(a.tags !== undefined ? { tags: (Array.isArray(a.tags) ? a.tags : []).map((x) => str(x, 'tags', 40).trim()).filter(Boolean).slice(0, 24) } : {}),
            ...(a.license !== undefined ? { license: str(a.license, 'license', 60).trim().toLowerCase() } : {}),
            ...(a.attribution !== undefined ? { attribution: str(a.attribution, 'attribution', 300).trim() } : {}),
            ...(a.source !== undefined ? { source: str(a.source, 'source', 300).trim() } : {}),
            ...(a.category !== undefined ? { category: str(a.category, 'category', 40).trim().toLowerCase() } : {}),
          };
          const r = await store.describeSample(id, about, opt(a.name, (v) => str(v, 'name', 64).trim()));
          return r.ok ? { ok: true, sample: id, name: r.info.name, about: r.info.about ?? null } : failed(r);
        }
        case 'edit': {
          const id = resolveSample(store, a.sample);
          const ops = editOpsOf(a.ops);
          const into = a.track != null || a.slot != null ? { track: track0(a.track), slot: slot0(a.slot) } : undefined;
          const r = await store.editSample(id, ops, { ...(a.name !== undefined ? { name: str(a.name, 'name', 64) } : {}), ...(into ? { into } : {}) });
          if (!r.ok) return failed(r);
          return { ok: true, sample: r.id, name: r.info.name, from: id, seconds: secs(r.info.frames), ...(into ? { clip: { track: into.track + 1, slot: into.slot + 1 } } : {}), traits: traitsOut(r.info.traits) };
        }
        case 'tidy': {
          const track = track0(a.track), slot = slot0(a.slot);
          audioClipAt(store, track, slot);
          const r = await store.tidyClip(track, slot, { silence: opt(a.trim_silence, (v) => bool(v, 'trim_silence')) ?? true, snap: opt(a.snap, (v) => bool(v, 'snap')) ?? true });
          if (!r.ok) return failed(r);
          return { ok: true, track: track + 1, slot: slot + 1, ...audioOut(store, store.project.tracks[track]!.slots[slot]!) };
        }
        case 'map': {
          const track = track0(a.track ?? store.track + 1);
          const layout = oneOf(a.layout ?? (a.zones !== undefined ? 'zones' : 'pitched'), MAP_LAYOUTS, 'layout');
          const replace = opt(a.replace, (v) => bool(v, 'replace')) ?? false;
          let r;
          if (layout === 'clear') r = store.setKeymap(track, null);
          else if (layout === 'zones') {
            const rr = opt(a.rr, (v) => oneOf(v, ['cycle', 'random'] as const, 'rr'));
            r = store.setKeymap(track, { zones: zonesOf(store, a.zones), ...(rr === 'random' ? { rr } : {}) }, { replace });
          } else {
            if (!Array.isArray(a.samples) || !a.samples.length) throw new ToolError('samples is a list of sample ids or names');
            const ids = a.samples.map((x) => resolveSample(store, x));
            r = await store.mapSamples(track, ids, layout, {
              replace, add: opt(a.add, (v) => bool(v, 'add')) ?? false,
              ...(a.base !== undefined ? { base: intIn(a.base, 0, 127, 'base') } : {}), ...(a.root !== undefined ? { root: intIn(a.root, 0, 127, 'root') } : {}),
              ...(a.layer_db !== undefined ? { layerDb: numIn(a.layer_db, 0, 40, 'layer_db') } : {}), ...(a.layers !== undefined ? { layers: bool(a.layers, 'layers') } : {}),
            });
          }
          if (!r.ok) return failed(r);
          return { ok: true, track: track + 1, sampler: r.sampler, sampler_added: r.sampler !== 'keep', keymap: keymapOut(store, store.project.tracks[track]!.instrument?.keymap) };
        }
        case 'stretch': {
          const track = track0(a.track), slot = slot0(a.slot);
          audioClipAt(store, track, slot);
          let r = await store.stretchClip(track, slot);
          if (!r.ok && (r as { superseded?: true }).superseded) r = await store.stretchClip(track, slot);
          if (!r.ok) return failed(r);
          const c = store.project.tracks[track]!.slots[slot]!;
          return { ok: true, track: track + 1, slot: slot + 1, song_bpm: r.bpm, ...audioOut(store, c) };
        }
      }
    },
  },
  {
    name: 'record',
    description: 'Record takes from the live input (microphone or audio interface). arm (track): arms the track; the browser asks the person to allow the microphone, so it may fail until they do. disarm. start (track?, slot?: an empty slot, default the first empty one; a track that plays notes sends the take to another track, as the result says; start: "song" (default) from the next launch quantum, starting the transport if stopped, or "now" at once; count_in: bars of metronome before a "song" start; bars: stop by itself after that many bars). stop (now?: true ends at once, else at the next launch quantum): resolves with the new audio clip. With ● REC on, launching an empty slot on the armed track records too.',
    inputSchema: obj({ action: enumOf(RECORD_ACTIONS), track: T, slot: S, now: { type: 'boolean' }, start: enumOf(['song', 'now']), count_in: { type: 'integer', minimum: 0, maximum: 4 }, bars: { type: 'integer', minimum: 1, maximum: 64 } }, ['action']),
    async run(store, a) {
      const act = oneOf(a.action, RECORD_ACTIONS, 'action');
      switch (act) {
        case 'arm': {
          const track = track0(a.track);
          const ok = await store.armLive();
          if (!ok) return { ok: false, reason: store.studio.liveError || 'no live input: the person has to allow the microphone', live: store.studio.live };
          if (store.armed !== track) store.toggleArm(track);
          return { ok: true, armed: track + 1, live: store.studio.live };
        }
        case 'disarm':
          if (store.armed !== null) store.toggleArm(store.armed);
          return { ok: true, armed: null };
        case 'start': {
          const start = a.start === undefined ? undefined : oneOf(a.start, ['song', 'now'] as const, 'start');
          const num = (v: unknown, name: string, lo: number, hi: number) => { if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw new ToolError(`${name} must be a whole number ${lo}–${hi}`); return v; };
          const r = await store.recordTake(opt(a.track, track0), opt(a.slot, slot0), { start, countIn: opt(a.count_in, (v) => num(v, 'count_in', 0, 4)), bars: opt(a.bars, (v) => num(v, 'bars', 1, 64)) });
          return r.ok ? { ok: true, track: r.track + 1, slot: r.slot + 1, phase: store.take?.phase ?? null } : failed(r);
        }
        case 'stop': {
          if (!store.take) throw new ToolError('no take is recording');
          const r = await store.stopTake(opt(a.now, (v) => bool(v, 'now')) ?? false);
          if (!r.ok) return failed(r);
          const c = store.project.tracks[r.track]!.slots[r.slot]!;
          return { ok: true, track: r.track + 1, slot: r.slot + 1, sampler: r.sampler, ...audioOut(store, c) };
        }
      }
    },
  },
];
