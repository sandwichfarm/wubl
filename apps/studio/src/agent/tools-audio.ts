/**
 * Audio tools (issue #25): import, list and delete samples, slice and stretch audio clips, arm and record takes.
 * `clip` action `audio` and `track` action `bounce` (tools-studio.ts) call the helpers here.
 * Sample bytes go straight to the sample store: never into the project, the history or a tool result.
 * Only types come from the store, so the tests run these against a stand-in.
 */
import { SAMPLE_RATE, SCENES, TICKS_PER_BAR, MAX_TRACKS, type Clip } from '@wubl/engine';
import type { Store } from '../state.svelte.ts';
import { beats, bool, intIn, numIn, obj, oneOf, opt, slot0, str, ToolError, track0, type AgentTool } from './args.ts';

const T = { type: 'integer', minimum: 1, maximum: MAX_TRACKS };
const S = { type: 'integer', minimum: 1, maximum: SCENES };
const enumOf = (xs: readonly string[]) => ({ type: 'string', enum: xs });

/** The parts of the store these tools use. */
export type AudioStore = Pick<Store, 'project' | 'track' | 'scene' | 'samples' | 'sampleUsage' | 'armed' | 'take' | 'studio' | 'audioWork'
  | 'importSampleBytes' | 'placeSample' | 'deleteSample' | 'setAudio' | 'sliceClip' | 'stretchClip' | 'stretchStatus'
  | 'toggleArm' | 'armLive' | 'recordTake' | 'stopTake' | 'bounce'>;

const SAMPLE_ACTIONS = ['import', 'list', 'delete', 'slice', 'stretch'] as const;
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

function usedBy(store: AudioStore, id: string): { track: number; slot: number }[] {
  return store.project.tracks.flatMap((t, i) => t.slots.flatMap((c, s) => (c?.audio && (c.audio.sample === id || c.audio.stretched?.sample === id) ? [{ track: i + 1, slot: s + 1 }] : [])));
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
    description: 'Audio samples, stored once in this browser by content hash (never in the project file). import: data (the file\'s bytes as base64: WAV, AIFF, FLAC, MP3, OGG; up to ~11 MB, use url for bigger) or url (http(s), fetched by the page, so the server must allow CORS), name, optional track + slot (default: the selection); it makes an audio clip there and adds the sampler instrument if the track has none (an empty track is picked if the track has another instrument with note clips). list: stored samples, what uses them, MB used of the budget. delete (sample: id, hex prefix or name): refused while a clip uses it. slice (track, slot; mode transients, 1/4, 1/8, 1/16 or off, or count 2–64 equal slices): writes the slices as notes (note 36 + i plays slice i) and returns them. stretch (track, slot): turns WARP on and renders the time-stretch to the song tempo now; returns when the clip plays it. Clip trim, gain, reverse, source bpm and warp are clip action audio; bouncing is track action bounce.',
    inputSchema: obj({
      action: enumOf(SAMPLE_ACTIONS), data: { type: 'string' }, url: { type: 'string' }, name: { type: 'string', maxLength: 80 }, sample: { type: 'string' },
      track: T, slot: S, mode: enumOf(SLICE_MODES), count: { type: 'integer', minimum: 2, maximum: 64 },
    }, ['action']),
    async run(store, a) {
      const act = oneOf(a.action, SAMPLE_ACTIONS, 'action');
      switch (act) {
        case 'import': {
          if ((a.data == null) === (a.url == null)) throw new ToolError('pass either data (base64) or url');
          const target = a.track != null || a.slot != null ? { track: opt(a.track, track0) ?? store.track, slot: opt(a.slot, slot0) ?? store.scene } : undefined;
          const got = a.url != null ? await fetchBytes(a.url) : { bytes: fromBase64(a.data), name: 'sample' };
          const name = opt(a.name, (v) => str(v, 'name', 80).trim()) ?? got.name;
          const r = await store.importSampleBytes(got.bytes, name, target);
          if (!r.ok) return failed(r);
          const c = store.project.tracks[r.track]!.slots[r.slot]!;
          return { ok: true, track: r.track + 1, slot: r.slot + 1, sampler: r.sampler, sampler_added: r.sampler !== 'keep', seconds: secs(store.audioWork.info(r.sample)?.frames ?? c.audio!.frames), ...audioOut(store, c) };
        }
        case 'list':
          return {
            samples: store.samples.map((s) => ({ sample: s.id, name: s.name, seconds: Math.round(s.seconds * 1000) / 1000, mb: mb(s.bytes), used_by: usedBy(store, s.id) })),
            used_mb: mb(store.sampleUsage.used), budget_mb: mb(store.sampleUsage.budget),
          };
        case 'delete': {
          const id = resolveSample(store, a.sample);
          const users = usedBy(store, id);
          if (users.length) return { ok: false, reason: `in use by ${users.map((u) => `track ${u.track} slot ${u.slot}`).join(', ')}: delete or change those clips first` };
          const r = await store.deleteSample(id);
          return r.ok ? { ok: true, deleted: id } : failed(r);
        }
        case 'slice': {
          const track = track0(a.track), slot = slot0(a.slot);
          audioClipAt(store, track, slot);
          if (a.mode != null && a.count != null) throw new ToolError('pass mode or count, not both');
          const mode = a.count != null ? intIn(a.count, 2, 64, 'count') : oneOf(a.mode ?? 'transients', SLICE_MODES, 'mode');
          const r = await store.sliceClip(track, slot, mode);
          if (!r.ok) return failed(r);
          const c = store.project.tracks[track]!.slots[slot]!;
          return { ok: true, track: track + 1, slot: slot + 1, slices: r.slices, bars: c.lengthTicks / TICKS_PER_BAR, notes: notesOut(c) };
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
