import { builtinPin } from './builtin-projection.ts';
/**
 * Audio clips in the studio (issue #25): the pure part. Every action here is a
 * `Project → Project | reason` function, so the store applies it as one edit
 * (one undo step with one label), and the rules can be tested without audio.
 *
 * Imports only the engine: no runes, no workers, no Web Audio.
 */
import { audioBars, audioNotes, compileTempo, emptyArrangement, gridSlices, keymapSamples, MAX_SLICES, newId, newRegion, normalizeAudio, ROOT_NOTE, SAMPLE_RATE, SCENES, songFrame, TICKS_PER_BAR, transientSlices, type AudioClip, type Clip, type DeviceRef, type Project, type Track } from '@wubl/engine';

/** The bundled sampler's kind. */
export const SAMPLER = 'sampler';

/** Where an audio clip may go, and what happens to the instrument there. */
export type Placement =
  | { readonly ok: true; readonly track: number; readonly instrument: 'keep' | 'add' | 'replace' }
  | { readonly ok: false; readonly reason: string };

/** A track with clips that play notes on its instrument (audio clips do not count). */
export const hasNoteClips = (t: Track): boolean => t.slots.some((c) => !!c && !c.audio && c.notes.length > 0);
/** No instrument and no clips. */
export const isEmptyTrack = (t: Track): boolean => !t.instrument && t.slots.every((c) => !c);

/**
 * The sampler rules for putting audio on `track`: no instrument → add the
 * sampler; the sampler → keep it; another instrument → replace it only when
 * none of the track's clips plays notes on it, else the next empty track (no
 * instrument, no clips, searched after `track` then from the start), else refuse.
 */
export function samplerPlacement(p: Project, track: number): Placement {
  const t = p.tracks[track];
  if (!t) return { ok: false, reason: `there is no track ${track + 1}` };
  if (!t.instrument) return { ok: true, track, instrument: 'add' };
  if (t.instrument.kind === SAMPLER) return { ok: true, track, instrument: 'keep' };
  if (!hasNoteClips(t)) return { ok: true, track, instrument: 'replace' };
  const n = p.tracks.length;
  for (let k = 1; k < n; k++) {
    const i = (track + k) % n;
    if (isEmptyTrack(p.tracks[i]!)) return { ok: true, track: i, instrument: 'add' };
  }
  return { ok: false, reason: `${t.name} plays notes on its ${t.instrument.kind} and no track is empty` };
}

/** The track name a track gets with a fresh sampler (a numbered track takes the module's name, as LOAD does). */
const samplerName = (t: Track) => (/^\d+$/.test(t.name) ? 'SAMPLE' : t.name);

/** Put a sampler on track `i` (replacing its instrument). */
export function withSampler(p: Project, i: number, id = newId(SAMPLER)): Project {
  const ref: DeviceRef = { id, kind: SAMPLER, pin: builtinPin(SAMPLER), params: {} };
  return { ...p, tracks: p.tracks.map((t, j) => (j === i ? { ...t, instrument: ref, name: samplerName(t) } : t)) };
}

/** Clip length in ticks for an audio clip at the song tempo: whole bars of what it plays (warped: at its own tempo, since it is stretched to the song). */
export function audioLengthTicks(a: AudioClip, songBpm: number): number {
  return audioBars(a.frames, a.warp ? a.bpm : songBpm) * TICKS_PER_BAR;
}

/** True when `notes` are what `audioNotes` gives an unsliced clip (one root note from 0): safe to regenerate. */
export function hasDefaultNotes(c: Clip): boolean {
  return c.notes.length === 0 || (c.notes.length === 1 && c.notes[0]!.tick === 0 && c.notes[0]!.pitch === ROOT_NOTE);
}

/** A new audio clip for `a`, its length and notes worked out at the song tempo. */
export function newAudioClip(name: string, a: AudioClip, songBpm: number, opts: { lengthTicks?: number; id?: string } = {}): Clip {
  const audio = normalizeAudio(a);
  const lengthTicks = opts.lengthTicks ?? audioLengthTicks(audio, songBpm);
  return { id: opts.id ?? newId('clip'), name: name.trim().slice(0, 24) || 'AUDIO', lengthTicks, notes: audioNotes(audio, lengthTicks, songBpm), audio };
}

/** A clip name from a file name: no extension, upper case, at most 12 characters. */
export function clipName(file: string): string {
  return file.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[^\w\- ]+/g, ' ').trim().toUpperCase().slice(0, 12) || 'AUDIO';
}

export interface Placed { readonly project: Project; readonly track: number; readonly slot: number; readonly clip: Clip; readonly sampler: 'keep' | 'add' | 'replace' }

/**
 * Put audio clip `clip` at (`track`, `slot`), adding or swapping in the
 * sampler by the rules of `samplerPlacement` (which may move it to another
 * track, same slot). A clip already in the slot is replaced.
 */
export function placeAudioClip(p: Project, track: number, slot: number, clip: Clip): Placed | string {
  if (slot < 0 || slot >= SCENES) return `there is no slot ${slot + 1}`;
  const where = samplerPlacement(p, track);
  if (!where.ok) return where.reason;
  let next = where.instrument === 'keep' ? p : withSampler(p, where.track);
  next = { ...next, tracks: next.tracks.map((t, i) => (i === where.track ? { ...t, slots: t.slots.map((c, j) => (j === slot ? clip : c)) } : t)) };
  return { project: next, track: where.track, slot, clip, sampler: where.instrument };
}

/** What `setAudio` may change. */
export type AudioPatch = Partial<Pick<AudioClip, 'start' | 'frames' | 'gain' | 'reverse' | 'bpm' | 'warp'>>;

/**
 * Apply `patch` to an audio clip. Changes that move time (region, tempo, warp)
 * recompute the length in bars at the song tempo and regenerate notes the
 * clip did not have edited (sliced: always, slices are re-fitted to the region).
 * `sourceFrames` bounds the region. A source tempo change drops `stretched`
 * (it was rendered for the old ratio).
 */
export function patchAudio(c: Clip, patch: AudioPatch, songBpm: number, sourceFrames?: number): Clip {
  const a = c.audio;
  if (!a) return c;
  const max = sourceFrames ?? Infinity;
  const start = Math.max(0, Math.min(Math.round(patch.start ?? a.start), Number.isFinite(max) ? max - 1 : Infinity));
  const frames = Math.max(1, Math.min(Math.round(patch.frames ?? a.frames), max - start));
  const bpm = patch.bpm !== undefined ? Math.min(999, Math.max(20, Math.round(patch.bpm * 100) / 100)) : a.bpm;
  const timed = start !== a.start || frames !== a.frames || bpm !== a.bpm || (patch.warp !== undefined && !!patch.warp !== !!a.warp);
  const { stretched, slices } = a;
  const next = normalizeAudio({
    sample: a.sample,
    start, frames, bpm,
    gain: patch.gain ?? a.gain,
    ...(patch.reverse ?? a.reverse ? { reverse: true } : {}),
    ...(patch.warp ?? a.warp ? { warp: true } : {}),
    ...(slices ? { slices: slices.map((x) => x + a.start - start).filter((x) => x >= 0 && x < frames) } : {}),
    ...(stretched && bpm === a.bpm ? { stretched } : {}),
  });
  if (!timed) return { ...c, audio: next };
  const lengthTicks = audioLengthTicks(next, songBpm);
  const regen = (next.slices && next.slices.length > 1) || hasDefaultNotes(c);
  return { ...c, audio: next, lengthTicks, notes: regen ? audioNotes(next, lengthTicks, songBpm) : c.notes.filter((n) => n.tick < lengthTicks) };
}

/** How to slice: none, at transients, a grid per bar (`1/4` = a slice per beat), or exactly `n` equal slices. */
export type SliceMode = 'off' | 'transients' | '1/4' | '1/8' | '1/16' | number;

/**
 * Slice points for `mode` (frames from the region start). `mono` is the
 * region's mono signal, needed only for `transients`.
 */
export function slicePoints(c: Clip, mode: SliceMode, mono?: Float32Array): number[] | string {
  const a = c.audio;
  if (!a) return 'not an audio clip';
  if (mode === 'off') return [];
  if (mode === 'transients') {
    if (!mono) return 'the sample is not loaded';
    return transientSlices(mono, 16);
  }
  const per = mode === '1/4' ? 4 : mode === '1/8' ? 8 : mode === '1/16' ? 16 : null;
  const bars = Math.max(1, Math.round(c.lengthTicks / TICKS_PER_BAR));
  const n = per !== null ? bars * per : typeof mode === 'number' ? Math.round(mode) : NaN;
  if (!Number.isFinite(n) || n < 1) return 'slice count must be at least 1';
  if (n > MAX_SLICES) return `at most ${MAX_SLICES} slices (that is ${n})`;
  return gridSlices(a.frames, n);
}

/**
 * Slice → STEPS: write the slices and replace the notes with one note per
 * slice (note 36 + i plays slice i). `[]` (or one slice) unslices: one root note.
 */
export function sliceClip(c: Clip, slices: readonly number[], songBpm: number): Clip {
  const a = c.audio;
  if (!a) return c;
  const { slices: _old, ...rest } = a;
  const audio = normalizeAudio(slices.length > 1 ? { ...rest, slices } : rest);
  return { ...c, audio, notes: audioNotes(audio, c.lengthTicks, songBpm) };
}

/**
 * Record the stretched copy on a warped clip (rendered for `songBpm`): its
 * length becomes bars at the song tempo and notes are regenerated when sliced
 * or untouched.
 */
export function withStretched(c: Clip, sample: string, songBpm: number): Clip {
  const a = c.audio;
  if (!a) return c;
  const audio = normalizeAudio({ ...a, stretched: { sample, bpm: songBpm } });
  const lengthTicks = audioLengthTicks(audio, songBpm);
  const regen = (audio.slices && audio.slices.length > 1) || hasDefaultNotes(c);
  return { ...c, audio, lengthTicks, notes: regen ? audioNotes(audio, lengthTicks, songBpm) : c.notes.filter((n) => n.tick < lengthTicks) };
}

/** The stretch ratio a warped clip needs at `songBpm`, or a reason it can't be stretched. `stretch` and `zoneFor` must agree, so out of range is refused, not clamped. */
export function stretchRatio(a: AudioClip, songBpm: number): number | string {
  const r = a.bpm / songBpm;
  if (!(r >= 0.25 && r <= 4)) return `the song tempo is too far from the sample's (${a.bpm} → ${songBpm} BPM): at most 4× either way`;
  return r;
}

/** Whether a warped clip's stretched copy is in place for `songBpm` (`have`: the copy's bytes are stored). */
export function stretchReady(a: AudioClip, songBpm: number, have: (id: string) => boolean = () => true): boolean {
  return Math.abs(a.bpm - songBpm) <= 1e-6 || (!!a.stretched && Math.abs(a.stretched.bpm - songBpm) <= 1e-6 && have(a.stretched.sample));
}

/** Warped clips whose stretched copy is missing (or its bytes are gone, per `have`) or for another tempo. */
export function needsStretch(p: Project, have?: (id: string) => boolean): { track: number; slot: number; clip: Clip }[] {
  const out: { track: number; slot: number; clip: Clip }[] = [];
  p.tracks.forEach((t, track) => t.slots.forEach((c, slot) => {
    const a = c?.audio;
    if (c && a?.warp && !stretchReady(a, p.bpm, have)) out.push({ track, slot, clip: c });
  }));
  return out;
}

/** Every sample a project uses: clips (sources and stretched copies) and instrument keymaps. */
export function samplesUsed(p: Project): Set<string> {
  const s = new Set<string>();
  for (const t of p.tracks) {
    for (const id of trackSamples(t)) s.add(id);
    // A frozen track's audio is in use while it is frozen.
    if (t.frozen) s.add(t.frozen.sample);
  }
  return s;
}

/** The samples a track uses (what its sampler needs loaded): its clips' and its instrument's keymap. */
export function trackSamples(t: Track): string[] {
  const s = new Set<string>();
  for (const c of t.slots) if (c?.audio) { s.add(c.audio.sample); if (c.audio.stretched) s.add(c.audio.stretched.sample); }
  for (const id of keymapSamples(t.instrument?.keymap)) s.add(id);
  return [...s];
}

/** Find a clip by id (slots move: drags, swaps). */
export function findClip(p: Project, id: string): { track: number; slot: number; clip: Clip } | null {
  for (const [track, t] of p.tracks.entries()) for (const [slot, c] of t.slots.entries()) if (c?.id === id) return { track, slot, clip: c };
  return null;
}

export type BounceWhat = 'clip' | 'scene' | 'loop';

/**
 * Where a bounce lands: `into` if given (the slot must be empty), else the
 * first empty track (no instrument, no clips) in the same row (`row`). The
 * sampler rules then apply there.
 */
export function bounceTarget(p: Project, row: number, into?: { track: number; slot: number }): { track: number; slot: number } | string {
  if (into) {
    const t = p.tracks[into.track];
    if (!t) return `there is no track ${into.track + 1}`;
    if (into.slot < 0 || into.slot >= SCENES) return `there is no slot ${into.slot + 1}`;
    if (t.slots[into.slot]) return `slot ${into.slot + 1} of ${t.name} is not empty`;
    return into;
  }
  const free = p.tracks.findIndex(isEmptyTrack);
  if (free < 0) return 'no track is empty: choose where the bounce goes';
  return { track: free, slot: Math.max(0, Math.min(SCENES - 1, row)) };
}

/** One-line description of an audio change, for the undo history. */
export function describeAudio(a: AudioClip, b: AudioClip, name: string): string | null {
  if (a === b) return null;
  if (a.sample !== b.sample) return `replace sample · ${name}`;
  const sa = a.slices?.length ?? 0, sb = b.slices?.length ?? 0;
  if (sa !== sb || (a.slices ?? []).some((x, i) => b.slices?.[i] !== x)) return sb > 1 ? `slice ${name} · ${sb} slices` : `unslice ${name}`;
  if (!!a.warp !== !!b.warp) return `warp ${b.warp ? 'on' : 'off'} · ${name}`;
  if (a.bpm !== b.bpm) return `source ${b.bpm} BPM · ${name}`;
  if (a.stretched?.sample !== b.stretched?.sample || a.stretched?.bpm !== b.stretched?.bpm) return `stretch ${name}`;
  if (a.start !== b.start || a.frames !== b.frames) return `trim ${name}`;
  if (a.gain !== b.gain) return `gain ${name} ${b.gain.toFixed(1)} dB`;
  if (!!a.reverse !== !!b.reverse) return `${b.reverse ? 'reverse' : 'unreverse'} ${name}`;
  return `audio · ${name}`;
}

/**
 * Whole bars (song ticks from 0) that cover `frames` frames of audio at `sampleRate`, following the project's
 * tempo map: the length a flattened clip needs so its note lasts to the end of the frozen audio.
 */
export function barsCovering(p: Project, frames: number, sampleRate = SAMPLE_RATE): number {
  const steps = compileTempo(p.arrangement?.tempo ?? [], p.bpm);
  let bars = 1;
  while (bars < 100000 && songFrame(steps, p.bpm, bars * TICKS_PER_BAR, sampleRate, 0) < frames) bars++;
  return bars;
}

/**
 * Flatten a frozen track (pure): it becomes an audio track that plays the frozen audio from song start. Its
 * modules go (instrument and effects, with their automation lanes) and so do its clips and regions; it gets the
 * sampler, one audio clip in slot 1 playing sample `sample` (`frames` long at 48 kHz) from its first frame at
 * clip gain 0 dB, and one region from tick 0 covering the audio. Name, colour, fader, pan, mute, solo, sends,
 * output, strip tone and width and strip automation stay (same track id). `frames` and the tempo map decide the
 * clip's length in whole bars. Returns a reason when the track is not frozen.
 */
export function flattenTrack(p: Project, i: number, o: { readonly sample: string; readonly frames: number; readonly samplerId?: string; readonly clipId?: string; readonly regionId?: string }): Project | string {
  const t = p.tracks[i];
  if (!t) return `there is no track ${i + 1}`;
  if (!t.frozen) return `${t.name} is not frozen: freeze it first`;
  const lengthTicks = barsCovering(p, o.frames) * TICKS_PER_BAR;
  const clip = newAudioClip(t.name, { sample: o.sample, start: 0, frames: o.frames, gain: 0, bpm: p.bpm }, p.bpm, { lengthTicks, ...(o.clipId ? { id: o.clipId } : {}) });
  const gone = new Set([t.instrument?.id, ...t.effects.map((e) => e.id)].filter((x): x is string => !!x));
  const { frozen: _f, ...rest } = t;
  const track: Track = {
    ...rest,
    instrument: { id: o.samplerId ?? newId(SAMPLER), kind: SAMPLER, pin: builtinPin(SAMPLER), params: {} },
    effects: [],
    slots: Array.from({ length: SCENES }, (_, j) => (j === 0 ? clip : null)),
  };
  const a = p.arrangement ?? emptyArrangement(p.tracks.length);
  const region = { ...newRegion(0, 0, lengthTicks), ...(o.regionId ? { id: o.regionId } : {}) };
  const lanes = p.tracks.map((_, j) => (j === i ? [region] : a.lanes[j] ?? []));
  const automation = a.automation?.filter((l) => !gone.has(l.device));
  const { automation: _a, ...arr } = a;
  return {
    ...p,
    tracks: p.tracks.map((x, j) => (j === i ? track : x)),
    arrangement: { ...arr, lanes, ...(automation && automation.length ? { automation } : {}) },
  };
}

/** Where a take lands, decided before it records. `why` says why it moved (or what happens to the track), if anything. */
export type TakePlace = { readonly ok: true; readonly track: number; readonly slot: number; readonly sampler: 'keep' | 'add' | 'replace'; readonly why: string };

/**
 * Where a take asked for at (track, slot) lands: the sampler rules may move it to another track (one that plays
 * notes keeps its instrument). `slot` is kept if empty there, else the first empty slot after it; with no slot, the
 * first empty one from `scene`. A string says why it can't record.
 */
export function takePlacement(p: Project, track: number, slot: number | undefined, scene: number): TakePlace | string {
  const asked = p.tracks[track];
  if (!asked) return `there is no track ${track + 1}`;
  const where = samplerPlacement(p, track);
  if (!where.ok) return where.reason;
  const t = p.tracks[where.track]!;
  const from = slot ?? scene;
  let at = -1;
  for (let k = 0; k < SCENES && at < 0; k++) { const r = (from + k) % SCENES; if (!t.slots[r]) at = r; }
  if (at < 0) return `${t.name} has no empty clip slot`;
  const why = where.track !== track
    ? `${asked.name} plays notes on its ${asked.instrument?.kind ?? 'instrument'}, so the take goes on track ${where.track + 1}`
    : where.instrument === 'replace' ? `${t.name} has no note clips: its ${t.instrument?.kind ?? 'instrument'} becomes a sampler`
    : where.instrument === 'add' ? `${t.name} gets a sampler`
    : slot !== undefined && at !== slot ? `slot ${slot + 1} is taken, so slot ${at + 1}` : '';
  return { ok: true, track: where.track, slot: at, sampler: where.instrument, why };
}

/**
 * The region of a take without the silence at its ends: below 1/30 of its peak (about -30 dB), never below
 * -60 dBFS. `head` false keeps the start (a take on the song's grid). A little lead-in and tail are kept.
 */
export function trimSilence(pcm: Float32Array, head: boolean, rate = SAMPLE_RATE): { start: number; frames: number } {
  const frames = pcm.length >> 1;
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) { const x = Math.abs(pcm[i]!); if (x > peak) peak = x; }
  const thr = Math.max(0.001, peak / 30);
  const loud = (f: number) => Math.abs(pcm[f * 2]!) > thr || Math.abs(pcm[f * 2 + 1]!) > thr;
  let first = 0;
  while (first < frames && !loud(first)) first++;
  if (first >= frames) return { start: 0, frames };
  let last = frames - 1;
  while (last > first && !loud(last)) last--;
  const start = head ? Math.max(0, first - Math.round(rate * 0.02)) : 0;
  const end = Math.min(frames, last + 1 + Math.round(rate * 0.15));
  return { start, frames: Math.max(1, end - start) };
}
