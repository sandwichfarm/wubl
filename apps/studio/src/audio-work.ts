/**
 * Audio workflows (issue #25), the asynchronous part: import, record a take,
 * time-stretch, bounce. The store owns the reactive fields the UI reads
 * (`samples`, `sampleUsage`, `armed`, `take`, `stretching`) and has one thin
 * method per action that calls in here.
 *
 * Every result reaches the project as one synchronous edit after the await,
 * never a transaction held open across it, and finds its clip again by id
 * (slots move while a stretch or render runs).
 */
import { audioBars, guessBpm, MAX_SAMPLE_FRAMES, PPQ, resample, sampleId, SAMPLE_RATE as STORE_RATE, SCENES, sceneLengthTicks, sceneMeter, TICKS_PER_BAR, type Clip, type Meter, type Project } from '@wubl/engine';
import { RENDER_REASON } from './live-render.ts';
import type { Store } from './state.svelte.ts';
import { bounceTarget, clipName, findClip, takePlacement, trimSilence, type TakePlace, needsStretch, stretchReady, newAudioClip, patchAudio, placeAudioClip, samplesUsed, sliceClip, slicePoints, stretchRatio, withStretched, type AudioPatch, type BounceWhat, type SliceMode } from './audio-clips.ts';
import { autoKeymap, normalizeKeymap, type AutoSample, type Keymap } from '@wubl/engine';
import { decodeAudioFile, deleteSampleBytes, evictSample, getSample, listSamples, onSamplesChanged, putSample, regionMono, sampleInfo, sampleUsage, updateSampleInfo, type SampleInfo, type SampleTags } from './samples.ts';
import { characterise, TRAITS_VERSION, type Traits } from './analysis/sample.ts';
import { applyEdits, describeOps, tidyRegion, zeroCrossing, type EditOps } from './sample-edit.ts';
import { SAMPLER, withSampler } from './audio-clips.ts';
import { stretchPcm } from './audio/stretcher.ts';
import { RenderError, SAMPLE_RATE } from './audio/studio.ts';
import type { RenderWhat, SkippedModule } from './audio/studio.ts';
import { bounceTracks } from './audio/render-watch.ts';
import { chainLabel } from './audio/health.ts';

export type Fail = { readonly ok: false; readonly reason: string; /** The clip or tempo changed meanwhile (a stretch): worth another go. */ readonly superseded?: true };
export type PlaceResult = { readonly ok: true; readonly track: number; readonly slot: number; readonly clip: string; readonly sample: string; readonly sampler: 'keep' | 'add' | 'replace' } | Fail;
export type StretchResult = { readonly ok: true; readonly sample: string; readonly bpm: number; readonly lengthTicks: number } | Fail;
export type SliceResult = { readonly ok: true; readonly slices: number } | Fail;
export type BounceResult = (PlaceResult & { readonly ok: true; readonly frames: number; readonly seconds: number }) | Fail;
export type EditResult = { readonly ok: true; readonly id: string; readonly info: SampleInfo; readonly existed: boolean } | Fail;
export type MapResult = { readonly ok: true; readonly track: number; readonly keymap: Keymap; readonly sampler: 'keep' | 'add' | 'replace' } | Fail;
/** How `mapSamples` lays samples out: by detected pitch (an instrument), one key each (a kit), or one sample over every key. */
export type MapMode = 'pitched' | 'kit' | 'single';

/** A take being recorded: `waiting` for the launch quantum, `recording`, then `finishing` until the stop quantum. */
export interface TakeState {
  readonly track: number;
  readonly slot: number;
  readonly phase: 'waiting' | 'recording' | 'finishing';
  /** Seconds recorded so far (from the start quantum). */
  readonly seconds: number;
  /** The audible frame recording starts at (after any count-in). */
  readonly startFrame: number;
  /** Where it will stop, once known (a fixed length, or after stop). */
  readonly stopFrame: number | null;
  /** A fixed length in bars, or null (open). */
  readonly bars: number | null;
  readonly mode: 'song' | 'now';
}

export interface TakeOptions {
  /** 'song' (default): from the next launch quantum, starting the transport when stopped. 'now': at once. */
  readonly start?: 'song' | 'now';
  /** Bars of count-in (song start only): the metronome clicks through them. */
  readonly countIn?: number;
  /** Stop by itself after this many bars; absent or null: open. */
  readonly bars?: number | null;
  /** Launch the new clip when it lands (the armed-cell flow). Default true. */
  readonly launch?: boolean;
}

/** A take recorded this session, for the RECORD view's list. */
export interface TakeRecord { readonly clip: string; readonly sample: string; readonly name: string; readonly seconds: number }

export interface BounceOptions {
  readonly what: BounceWhat;
  /** clip: the clip's track (required); scene/loop: only this track, or every track when absent. */
  readonly track?: number;
  /** clip: the clip's slot. */
  readonly slot?: number;
  /** scene: the scene row. */
  readonly row?: number;
  readonly tap?: 'post-fx' | 'post-fader';
  /** Seconds of tail rendered after the end (in the sample, not in the clip length). Default 0. */
  readonly tail?: number;
  /** Where the new clip goes (an empty slot). Default: the first empty track, same row. */
  readonly into?: { readonly track: number; readonly slot: number };
}

const fail = (reason: string): Fail => ({ ok: false, reason });
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
function bounceError(e: unknown): string {
  return e instanceof RenderError && e.diagnostic.error === 'cancelled' ? 'bounce cancelled' : `bounce failed: ${errText(e)}`;
}

function requireCompleteBounce(p: Project, only: ReadonlySet<number> | null, skipped: readonly SkippedModule[]) {
  if (!skipped.length) return;
  const tracks = only && bounceTracks(p, only);
  const missing = skipped.find(m => !tracks || tracks.has(m.track));
  if (missing) throw new Error(`${missing.kind} on ${chainLabel(missing.track)} was ${missing.why}`);
}
const setSlot = (p: Project, track: number, slot: number, clip: Clip | null): Project =>
  ({ ...p, tracks: p.tracks.map((t, i) => (i === track ? { ...t, slots: t.slots.map((c, j) => (j === slot ? clip : c)) } : t)) });
const toStore = (pcm: Float32Array) => (SAMPLE_RATE === STORE_RATE ? pcm : resample(pcm, SAMPLE_RATE, STORE_RATE));

export class AudioWork {
  /** Every sample's info by id (derived copies too), kept in step with the store. */
  private infos = new Map<string, SampleInfo>();
  /** (source, ratio) → stretched sample id, so toggling a tempo back and forth renders once. */
  private readonly stretches = new Map<string, Promise<string>>();
  /** Clip id → the (sample, bpm, song bpm) whose automatic stretch failed: not retried until that changes. */
  private readonly stretchFailed = new Map<string, string>();
  private samplesLoaded = false;
  /** Clips (by id) with a stretch in flight → the promise. */
  private readonly inflight = new Map<string, Promise<StretchResult>>();
  private stretchTimer = 0;
  private rec: {
    track: number; slot: number; startFrame: number; stopFrame: number | null; stopping: boolean; base: number | null; frames: number;
    chunks: Float32Array[]; peaks: number[]; done: Promise<PlaceResult>; resolve: (r: PlaceResult) => void; timer: number;
    mode: 'song' | 'now'; launch: boolean; click: boolean | null;
  } | null = null;
  private takeCount = 0;

  private measuring: Promise<void> | null = null;
  private readonly measureQueue = new Set<string>();
  private measureTimer = 0;

  constructor(private readonly s: Store) {
    onSamplesChanged(() => void this.refreshSamples().then(() => this.measureSoon()));
    // A loaded song may have warped clips waiting for a stretch: look once the store is read.
    void this.refreshSamples().then(() => { this.samplesLoaded = true; this.projectChanged(); this.measureSoon(2000); });
  }

  /** Whether a sample's bytes are stored (true until the store has been read). */
  readonly have = (id: string): boolean => !this.samplesLoaded || this.infos.has(id);

  async refreshSamples(): Promise<void> {
    const all = await listSamples();
    this.infos = new Map(all.map((x) => [x.id, x]));
    this.s.samples = all.filter((x) => !x.derived && !x.candidate);
    this.s.sampleUsage = await sampleUsage();
  }

  info(id: string): SampleInfo | undefined { return this.infos.get(id); }

  // ------------------------------------------------------------ import + place

  async importSample(file: File | { bytes: ArrayBuffer; name: string }, target?: { track: number; slot: number }): Promise<PlaceResult> {
    const name = file.name;
    let pcm: Float32Array;
    try {
      const bytes = file instanceof Blob ? await file.arrayBuffer() : file.bytes;
      pcm = await decodeAudioFile(bytes, name);
    } catch (e) { return this.refuse(errText(e)); }
    const put = await putSample(pcm, name);
    if (!put.ok) return this.refuse(put.reason);
    this.infos.set(put.id, put.info);
    return this.placeSample(put.id, target?.track, target?.slot, `import ${clipName(name)}`);
  }

  /** An audio clip for a stored sample at (track, slot): the sampler rules apply; a clip in the slot is replaced. */
  async placeSample(id: string, track = this.s.track, slot = this.s.scene, label?: string): Promise<PlaceResult> {
    const info = this.infos.get(id) ?? (await sampleInfo(id));
    if (!info) return this.refuse('no such sample in this browser');
    const name = clipName(info.name);
    const clip = newAudioClip(name, { sample: id, start: 0, frames: info.frames, gain: 0, bpm: guessBpm(info.frames) }, this.s.project.bpm);
    return this.commit(track, slot, clip, label ?? `sample ${name}`);
  }

  private commit(track: number, slot: number, clip: Clip, label: string): PlaceResult {
    const r = placeAudioClip(this.s.project, track, slot, clip);
    if (typeof r === 'string') return this.refuse(r);
    this.s.edit(() => r.project, { devices: r.sampler !== 'keep', label });
    this.s.select({ track: r.track, scene: r.slot });
    return { ok: true, track: r.track, slot: r.slot, clip: clip.id, sample: clip.audio!.sample, sampler: r.sampler };
  }

  private refuse(reason: string): Fail { this.s.flash(reason); return fail(reason); }

  /** Delete a stored sample: refused while a clip uses it. Its unused stretched copies go with it. */
  async deleteSample(id: string): Promise<{ ok: true } | Fail> {
    const used = samplesUsed(this.s.project);
    if (used.has(id)) {
      const c = this.s.project.tracks.flatMap((t) => t.slots).find((x) => x?.audio?.sample === id || x?.audio?.stretched?.sample === id);
      const k = this.s.project.tracks.find((t) => t.instrument?.keymap?.zones.some((z) => z.sample === id));
      return this.refuse(c ? `${c.name} uses this sample` : k ? `the keymap on ${k.name} uses this sample` : 'the project uses this sample');
    }
    for (const x of this.infos.values()) if (x.derived?.from === id && !used.has(x.id)) { await deleteSampleBytes(x.id); this.s.studio.dropSample(x.id); }
    for (const [k] of this.stretches) if (k.startsWith(id + '|')) this.stretches.delete(k);
    await deleteSampleBytes(id);
    this.s.studio.dropSample(id);
    return { ok: true };
  }

  // ------------------------------------------------------------ clip edits

  setAudio(track: number, slot: number, patch: AudioPatch, coalesce?: string): { ok: true } | Fail {
    const c = this.s.project.tracks[track]?.slots[slot];
    if (!c?.audio) return fail('not an audio clip');
    const next = patchAudio(c, patch, this.s.project.bpm, this.infos.get(c.audio.sample)?.frames);
    if (next === c) return { ok: true };
    this.s.setClip(track, slot, next, coalesce);
    if (patch.warp !== undefined || patch.bpm !== undefined) this.projectChanged();
    return { ok: true };
  }

  /** Slice an audio clip; with `snap`, every cut moves back to the nearest zero crossing (within 5 ms) so slices start without a click. */
  async sliceClip(track: number, slot: number, mode: SliceMode, snap = false): Promise<SliceResult> {
    const c = this.s.project.tracks[track]?.slots[slot];
    if (!c?.audio) return fail('not an audio clip');
    const epoch = this.s.projectEpoch;
    let mono: Float32Array | undefined;
    let pcm: Float32Array | null = null;
    if (mode === 'transients' || snap) {
      pcm = await getSample(c.audio.sample);
      if (!pcm) return this.refuse('the sample is not on this machine');
      if (mode === 'transients') mono = regionMono(pcm, c.audio.start, c.audio.frames);
    }
    let pts = slicePoints(c, mode, mono);
    if (typeof pts === 'string') return this.refuse(pts);
    if (snap && pcm) { const a = c.audio.start; pts = pts.map((x, i) => (i === 0 ? x : Math.max(0, zeroCrossing(pcm!, a + x, 240, -1) - a))); }
    const now = findClip(this.s.project, c.id);
    // Slicing replaces the notes. A load, trim or edit while sample bytes were
    // being read must never be overwritten, even if the clip has the same ID.
    if (this.s.projectEpoch !== epoch || now?.clip !== c || this.s.project.tracks[now.track]?.frozen) return fail('the clip changed while slicing');
    const next = sliceClip(now.clip, pts, this.s.project.bpm);
    const n = next.audio?.slices?.length ?? 0;
    this.s.edit((p) => setSlot(p, now.track, now.slot, next), { label: n > 1 ? `slice ${c.name} · ${n} slices` : `unslice ${c.name}` });
    return { ok: true, slices: n };
  }

  /** Clip gain so the region's peak sits at 0 dBFS. */
  async normaliseClip(track: number, slot: number): Promise<{ ok: true; gain: number } | Fail> {
    const c = this.s.project.tracks[track]?.slots[slot];
    if (!c?.audio) return fail('not an audio clip');
    const pcm = await getSample(c.audio.sample);
    if (!pcm) return this.refuse('the sample is not on this machine');
    let peak = 0;
    const a = c.audio;
    for (let i = a.start * 2, e = Math.min(pcm.length, (a.start + a.frames) * 2); i < e; i++) peak = Math.max(peak, Math.abs(pcm[i]!));
    if (peak < 1e-6) return this.refuse('the region is silent');
    const gain = Math.round(Math.min(24, -20 * Math.log10(peak)) * 10) / 10;
    const now = findClip(this.s.project, c.id);
    if (!now) return fail('the clip is gone');
    this.s.edit((p) => setSlot(p, now.track, now.slot, patchAudio(now.clip, { gain }, p.bpm)), { label: `normalise ${c.name}` });
    return { ok: true, gain };
  }

  // ------------------------------------------------------------ stretch

  /** The project changed (an edit, undo, load, tempo): re-render stale stretches, debounced. */
  projectChanged(): void {
    clearTimeout(this.stretchTimer);
    this.stretchTimer = window.setTimeout(() => {
      for (const { clip } of needsStretch(this.s.project, this.have)) {
        if (this.inflight.has(clip.id) || this.stretchFailed.get(clip.id) === this.failKey(clip)) continue;
        void this.stretchById(clip.id, false);
      }
    }, 400);
  }

  /**
   * Warp a clip to the song tempo now: turns WARP on if it is off, renders the stretch (or reuses one) and
   * resolves when the clip plays it. Agent tools await this.
   */
  async stretchClip(track: number, slot: number): Promise<StretchResult> {
    const c = this.s.project.tracks[track]?.slots[slot];
    if (!c?.audio) return fail('not an audio clip');
    if (!c.audio.warp) this.s.setClip(track, slot, patchAudio(c, { warp: true }, this.s.project.bpm));
    return this.stretchById(c.id, true);
  }

  /** A clip's stretch in flight, if any (to await it). */
  stretching(clipId: string): Promise<StretchResult> | null { return this.inflight.get(clipId) ?? null; }

  private stretchById(clipId: string, explicit: boolean): Promise<StretchResult> {
    const running = this.inflight.get(clipId);
    if (running) return running;
    const job = this.runStretch(clipId, explicit).then((r) => {
      this.inflight.delete(clipId);
      const c = findClip(this.s.project, clipId)?.clip;
      if (r.ok || !c) this.stretchFailed.delete(clipId);
      // The tempo or clip moved on meanwhile: go again. A real failure waits until the clip or tempo changes.
      else if (r.superseded) this.projectChanged();
      else this.stretchFailed.set(clipId, this.failKey(c));
      return r;
    });
    this.inflight.set(clipId, job);
    return job;
  }

  private failKey(c: Clip): string { return `${c.audio?.sample}|${c.audio?.bpm}|${this.s.project.bpm}`; }

  private status(clipId: string, v: string | null): void {
    const { [clipId]: _, ...rest } = this.s.stretching;
    this.s.stretching = v === null ? rest : { ...rest, [clipId]: v };
  }

  private async runStretch(clipId: string, explicit: boolean): Promise<StretchResult> {
    const found = findClip(this.s.project, clipId);
    const a = found?.clip.audio;
    if (!found || !a) return fail('not an audio clip');
    const bpm = this.s.project.bpm;
    if (a.stretched && stretchReady(a, bpm, this.have)) return { ok: true, sample: a.stretched.sample, bpm, lengthTicks: found.clip.lengthTicks };
    const ratio = stretchRatio(a, bpm);
    if (typeof ratio === 'string') { this.status(clipId, ratio); return fail(ratio); }
    let id: string;
    if (Math.abs(ratio - 1) < 1e-9) id = a.sample;
    else {
      const key = `${a.sample}|${ratio}`;
      let p = this.stretchIds.has(key) && !this.infos.has(this.stretchIds.get(key)!) ? undefined : this.stretches.get(key);
      if (!p) {
        const src = this.infos.get(a.sample);
        p = (async () => {
          const pcm = await getSample(a.sample);
          if (!pcm) throw new Error('the sample is not on this machine');
          if (Math.round((pcm.length >> 1) * ratio) > MAX_SAMPLE_FRAMES) throw new Error('stretched, the sample would be longer than 10 min');
          const out = await stretchPcm(pcm, ratio);
          const put = await putSample(out.pcm, `${src?.name ?? 'sample'} @ ${bpm} BPM`, { derived: { from: a.sample }, id: out.id });
          if (!put.ok) throw new Error(put.reason);
          this.infos.set(put.id, put.info);
          this.stretchIds.set(key, put.id);
          return put.id;
        })();
        this.stretches.set(key, p);
        p.catch(() => this.stretches.delete(key));
      }
      this.status(clipId, 'rendering');
      try { id = await p; } catch (e) { this.status(clipId, errText(e)); return explicit ? this.refuse(errText(e)) : fail(errText(e)); }
    }
    this.status(clipId, null);
    const now = findClip(this.s.project, clipId);
    const b = now?.clip.audio;
    if (!now || !b || b.sample !== a.sample || b.bpm !== a.bpm || !b.warp || this.s.project.bpm !== bpm) return { ok: false, reason: 'the clip or the tempo changed while stretching', superseded: true };
    const next = withStretched(now.clip, id, bpm);
    // Automatic re-renders are derived data: kept out of the history, so they never clear redo.
    this.s.edit((p) => setSlot(p, now.track, now.slot, next), explicit ? { label: `stretch ${now.clip.name}` } : { history: false });
    // The copy for the old tempo goes, unless another clip uses it: each tempo would otherwise keep a full-size
    // copy in the store and in the sampler. Undo back to it renders it again (see `have`).
    const old = b.stretched?.sample;
    if (old && old !== id && old !== a.sample && !samplesUsed(this.s.project).has(old)) void this.forgetStretch(old);
    return { ok: true, sample: id, bpm, lengthTicks: next.lengthTicks };
  }

  /** (source, ratio) → id of finished stretches, to forget the memo when a copy is deleted. */
  private readonly stretchIds = new Map<string, string>();

  private async forgetStretch(id: string): Promise<void> {
    for (const [k, v] of this.stretchIds) if (v === id) { this.stretchIds.delete(k); this.stretches.delete(k); }
    await deleteSampleBytes(id);
    this.s.studio.dropSample(id);
  }

  // ------------------------------------------------------------ record

  get takeDone(): Promise<PlaceResult> | null { return this.rec?.done ?? null; }

  /** Peak per input chunk of the take so far (from its start frame), for drawing it as it grows. */
  takePeaks(): readonly number[] { return this.rec?.peaks ?? []; }

  /** Frames per tick at the song tempo now (tempo changes during a take are not followed). */
  private framesPerTick(): number { return (SAMPLE_RATE * 60) / (this.s.studio.scheduler.bpm * PPQ); }

  /** The audible frame of the next launch quantum (now, when stopped). */
  private quantumFrame(): number {
    const sch = this.s.studio.scheduler;
    const f = this.s.studio.audio.position();
    const tick = sch.tickAtFrame(f);
    if (tick === null) return f;
    // Imported values use the same whole-tick grid as the playback score.
    const q = Math.max(1, Math.round(this.s.project.launchQuantum));
    const next = Math.ceil(tick / q - 1e-9) * q;
    return Math.round(f + (next - tick) * this.framesPerTick());
  }

  /**
   * Where a take asked for at (track, slot) lands, decided before it records: the sampler rules may move it to
   * another track (one that plays notes keeps its instrument). `slot` is kept if empty there, else the first empty
   * slot from it; with no slot, the first empty one from the selected row. `why` says why it moved, if it did.
   */
  takeTarget(track = this.s.armed ?? this.s.track, slot?: number): TakePlace | Fail {
    const r = takePlacement(this.s.project, track, slot, this.s.scene);
    return typeof r === 'string' ? fail(r) : r;
  }

  private checkTake(track: number, slot?: number): TakePlace | Fail {
    if (this.s.liveRender) return fail(RENDER_REASON);
    if (this.rec) return fail('already recording a take');
    if (this.s.live === 'pending') return fail("waiting for the microphone: answer the browser's prompt");
    return this.takeTarget(track, slot);
  }

  /**
   * Record the live input into an empty slot, decided up front by `takeTarget` (default: the armed or selected
   * track). `start: 'song'` (default): from the next launch quantum, plus `countIn` bars with the metronome; starts
   * the transport when stopped. `start: 'now'`: at once, the transport left as it is. `bars`: stop by itself after
   * that many bars (at the song tempo). Resolves once capture is set up; `takeDone` resolves with the new clip.
   *
   * Timing: chunks are placed by the audible frame when the first one arrives, then counted; input latency is
   * not compensated (a take can sit a few ms late).
   */
  async recordTake(track = this.s.armed ?? this.s.track, slot?: number, o: TakeOptions = {}): Promise<{ ok: true; track: number; slot: number } | Fail> {
    const target = this.checkTake(track, slot);
    if (!target.ok) return this.refuse(target.reason);
    if (this.s.live !== 'on' && !(await this.s.armLive())) return this.refuse(this.s.liveError || 'no live input: allow the microphone');
    // The project or the live modules may have changed while asking for the microphone.
    const again = this.checkTake(track, slot);
    if (!again.ok) return this.refuse(again.reason);
    void this.s.studio.resume();
    const sch = this.s.studio.scheduler;
    const mode = o.start ?? 'song';
    const bar = TICKS_PER_BAR * this.framesPerTick();
    const countIn = mode === 'song' ? Math.max(0, Math.min(4, Math.round(o.countIn ?? 0))) : 0;
    let startFrame: number;
    if (mode === 'now') startFrame = this.s.studio.audio.position();
    else if (sch.playing) startFrame = this.quantumFrame() + Math.round(countIn * bar);
    else { startFrame = sch.frontier + Math.round(countIn * bar); this.s.togglePlay(); }
    const clickWas = this.s.studio.metronome;
    if (countIn > 0) this.s.studio.metronome = true;
    const bars = o.bars && o.bars > 0 ? Math.min(64, Math.round(o.bars)) : null;
    let resolve!: (r: PlaceResult) => void;
    const done = new Promise<PlaceResult>((r) => { resolve = r; });
    this.rec = {
      track: again.track, slot: again.slot, startFrame, stopFrame: bars ? startFrame + Math.round(bars * bar) : null, stopping: false,
      base: null, frames: 0, chunks: [], peaks: [], done, resolve, timer: 0, mode, launch: o.launch ?? true, click: countIn > 0 ? clickWas : null,
    };
    this.s.take = { track: again.track, slot: again.slot, phase: 'waiting', seconds: 0, startFrame, stopFrame: this.rec.stopFrame, bars, mode };
    this.s.studio.liveTap = (data) => this.onChunk(data);
    return { ok: true, track: again.track, slot: again.slot };
  }

  private onChunk(data: Float32Array): void {
    const r = this.rec;
    if (!r) return;
    const n = data.length >> 1;
    if (r.base === null) r.base = this.s.studio.audio.position() - n;
    r.chunks.push(data.slice());
    const from = r.base + r.frames;
    r.frames += n;
    const end = r.base + r.frames;
    if (end > r.startFrame) {
      let pk = 0;
      for (let i = Math.max(0, r.startFrame - from) * 2; i < data.length; i++) { const x = Math.abs(data[i]!); if (x > pk) pk = x; }
      r.peaks.push(pk);
    }
    // The count-in is over: the metronome goes back to how it was.
    if (r.click !== null && end > r.startFrame) { this.s.studio.metronome = r.click; r.click = null; }
    const secs = Math.max(0, end - r.startFrame) / SAMPLE_RATE;
    const phase = end <= r.startFrame ? 'waiting' : r.stopping ? 'finishing' : 'recording';
    const t = this.s.take;
    if (Math.floor(secs * 10) !== Math.floor((t?.seconds ?? 0) * 10) || phase !== t?.phase) this.s.take = { ...t!, phase, seconds: secs };
    if (r.stopFrame !== null ? end >= r.stopFrame : end - r.startFrame >= MAX_SAMPLE_FRAMES * (SAMPLE_RATE / STORE_RATE)) {
      if (r.stopFrame === null) r.stopFrame = end;
      void this.finishTake();
    }
  }

  /**
   * Stop the take at the next launch quantum (`now`: at once, e.g. the transport stopped; a take started 'now'
   * always stops at once). Stopped before it started, nothing is kept. Resolves with the new clip.
   */
  stopTake(now = false): Promise<PlaceResult> {
    const r = this.rec;
    if (!r) return Promise.resolve(fail('not recording'));
    const playing = this.s.studio.scheduler.playing;
    const at = Math.max(r.startFrame, now || !playing || r.mode === 'now' ? this.s.studio.audio.position() : this.quantumFrame());
    if (r.stopping && r.stopFrame !== null && at >= r.stopFrame) return r.done;
    r.stopFrame = r.stopFrame === null ? at : Math.min(r.stopFrame, at);
    r.stopping = true;
    if (this.s.take) this.s.take = { ...this.s.take, phase: 'finishing', stopFrame: r.stopFrame };
    // If the input stalls, finish with what arrived.
    clearTimeout(r.timer);
    const wait = Math.max(0, (r.stopFrame - this.s.studio.audio.position()) / SAMPLE_RATE) * 1000 + 1500;
    r.timer = window.setTimeout(() => void this.finishTake(), wait);
    if (r.base !== null && r.base + r.frames >= r.stopFrame) void this.finishTake();
    return r.done;
  }

  /** Throw the take away (ESC): nothing is stored. */
  cancelTake(): boolean {
    const r = this.rec;
    if (!r) return false;
    this.rec = null;
    clearTimeout(r.timer);
    if (r.click !== null) this.s.studio.metronome = r.click;
    this.s.studio.liveTap = null;
    this.s.take = null;
    r.resolve(fail('the take was thrown away'));
    return true;
  }

  private async finishTake(): Promise<void> {
    const r = this.rec;
    if (!r) return;
    this.rec = null;
    clearTimeout(r.timer);
    if (r.click !== null) this.s.studio.metronome = r.click;
    this.s.studio.liveTap = null;
    this.s.take = null;
    const stop = r.stopFrame ?? (r.base ?? 0) + r.frames;
    const from = Math.max(0, r.startFrame - (r.base ?? r.startFrame));
    const to = Math.min(r.frames, stop - (r.base ?? r.startFrame));
    if (to - from < SAMPLE_RATE * 0.05) { r.resolve(this.refuse('the take was too short (or no input arrived)')); return; }
    const pcm = new Float32Array((to - from) * 2);
    let at = 0;
    let off = 0;
    for (const c of r.chunks) {
      const n = c.length >> 1;
      const lo = Math.max(from, off), hi = Math.min(to, off + n);
      if (hi > lo) { pcm.set(c.subarray((lo - off) * 2, (hi - off) * 2), at); at += (hi - lo) * 2; }
      off += n;
    }
    const out = toStore(pcm);
    const name = `TAKE ${++this.takeCount}`;
    const put = await putSample(out, name);
    if (!put.ok) { r.resolve(this.refuse(put.reason)); return; }
    this.infos.set(put.id, put.info);
    const frames = out.length >> 1;
    // Silence at the ends is left out of the region (the sample keeps it, so the edges can be dragged back). A take
    // on the song's grid keeps its start, so it stays in time; a fixed length is kept whole.
    const region = r.stopping || r.stopFrame === null ? trimSilence(out, r.mode === 'now') : { start: 0, frames };
    const bpm = this.s.project.bpm;
    const clip = newAudioClip(name, { sample: put.id, start: region.start, frames: region.frames, gain: 0, bpm }, bpm);
    const target = this.s.project.tracks[r.track]?.slots[r.slot] ? this.takeTarget(r.track, r.slot) : { ok: true as const, track: r.track, slot: r.slot };
    if (!target.ok) { r.resolve(this.refuse(`${target.reason}: the take is in SAMPLES`)); return; }
    const res = this.commit(target.track, target.slot, clip, `record ${name}`);
    if (res.ok) this.s.takes = [...this.s.takes, { clip: res.clip, sample: put.id, name, seconds: region.frames / STORE_RATE }];
    // Launched from an armed track's cell, like a looper: the take plays on from the next quantum. From RECORD it waits.
    if (res.ok && r.launch && this.s.studio.scheduler.playing) this.s.studio.scheduler.launch(res.track, res.slot);
    r.resolve(res);
  }

  /**
   * Remove a recorded take's clip (one undo step). Its sample stays in SAMPLES, so undo brings the clip back whole;
   * delete it there to free the space.
   */
  discardTake(clipId: string): { ok: true } | Fail {
    const at = findClip(this.s.project, clipId);
    this.s.takes = this.s.takes.filter((k) => k.clip !== clipId);
    if (!at) return fail('that take is not in a slot any more');
    this.s.edit((p) => setSlot(p, at.track, at.slot, null), { label: `discard ${at.clip.name}` });
    return { ok: true };
  }

  // ------------------------------------------------------------ bounce

  /**
   * Bounce to audio: render offline (the export renderer), store the result, and put it in an empty slot as an
   * audio clip (the sampler rules apply there). Live playback stops while it renders.
   */
  async bounce(o: BounceOptions): Promise<BounceResult> {
    const p = this.s.project;
    if (this.s.liveRender) return this.refuse(RENDER_REASON);
    let what: RenderWhat;
    let lengthTicks: number | undefined;
    let meter: Meter | undefined;
    let only: Set<number> | null = o.track !== undefined ? new Set([o.track]) : null;
    let row = o.row ?? this.s.scene;
    let label: string;
    if (o.what === 'clip') {
      const track = o.track ?? this.s.track;
      const slot = o.slot ?? this.s.scene;
      const c = p.tracks[track]?.slots[slot];
      if (!c) return this.refuse('no clip to bounce');
      if (!p.tracks[track]!.instrument) return this.refuse(`${p.tracks[track]!.name} has no instrument`);
      only = new Set([track]);
      row = slot;
      lengthTicks = c.lengthTicks;
      meter = c.meter;
      what = [{ row, lengthTicks }];
      label = `bounce ${c.name}`;
    } else if (o.what === 'scene') {
      lengthTicks = sceneLengthTicks(p, row);
      if (!lengthTicks) return this.refuse(`scene ${row + 1} is empty`);
      const { beats, unit, groups } = sceneMeter(p, row);
      if (beats !== 4 || unit !== 4 || groups) meter = { beats, unit, ...(groups ? { groups } : {}) };
      what = [{ row, lengthTicks }];
      label = `bounce scene ${p.scenes[row]?.name ?? row + 1}`;
    } else {
      const loop = this.s.arrangement.loop;
      if (loop.endTick <= loop.startTick) return this.refuse('set a loop on the timeline first');
      what = { startTick: loop.startTick, endTick: loop.endTick };
      label = 'bounce loop';
    }
    if (only && !p.tracks[[...only][0]!]) return this.refuse('no such track');
    const target = bounceTarget(p, row, o.into);
    if (typeof target === 'string') return this.refuse(target);
    const tail = Math.max(0, Math.min(30, o.tail ?? 0));
    this.s.exportProgress = 0;
    let pcm: Float32Array;
    let body: number;
    try {
      // One track: post-fx by default (its chain output). Several: post-fader, so mute and solo count as heard.
      const tap = o.tap ?? (only && only.size === 1 ? 'post-fx' : 'post-fader');
      const r = await this.s.studio.renderBuffers(what, tail, [{ only, tap }], (x) => { this.s.exportProgress = x; });
      requireCompleteBounce(p, only, r.skipped);
      pcm = toStore(r.pcm[0]!.slice());
      body = Math.round(r.bodyFrames * (STORE_RATE / r.sampleRate));
    } catch (e) {
      return this.refuse(bounceError(e));
    } finally {
      this.s.exportProgress = null;
    }
    const put = await putSample(pcm, label.replace(/^bounce /, 'BOUNCE '));
    if (!put.ok) return this.refuse(put.reason);
    this.infos.set(put.id, put.info);
    const frames = pcm.length >> 1;
    const bpm = this.s.project.bpm;
    const audio = newAudioClip(clipName(label.replace(/^bounce /, '')), { sample: put.id, start: 0, frames, gain: 0, bpm }, bpm, { lengthTicks: lengthTicks ?? audioBars(body, bpm) * TICKS_PER_BAR });
    const clip = meter ? { ...audio, meter } : audio;
    // The project may have moved on while rendering: check the target again.
    const again = bounceTarget(this.s.project, row, o.into ?? target);
    if (typeof again === 'string') return this.refuse(`${again}: the bounce is in the BROWSER`);
    const res = this.commit(again.track, again.slot, clip, label);
    return res.ok ? { ...res, frames, seconds: frames / STORE_RATE } : res;
  }

  // ------------------------------------------------------------ characterise, edit, keymaps (issue #47)

  /** Measure, after `delay` ms, every listed sample with no traits or old ones (one at a time, yielding between). */
  measureSoon(delay = 300): void {
    if (typeof window === 'undefined') return;
    clearTimeout(this.measureTimer);
    this.measureTimer = window.setTimeout(() => void this.measureMissing(), delay);
  }

  /** Measure every sample still unmeasured; resolves when all are done. Search awaits this. */
  measureMissing(): Promise<void> {
    for (const x of this.infos.values()) if (!x.derived && x.traits?.version !== TRAITS_VERSION) this.measureQueue.add(x.id);
    if (this.measuring) return this.measuring;
    if (!this.measureQueue.size) return Promise.resolve();
    this.measuring = (async () => {
      while (this.measureQueue.size) {
        const id = this.measureQueue.values().next().value as string;
        this.measureQueue.delete(id);
        try { await this.measure(id); } catch (e) { console.warn('[wubl] could not measure sample', e); }
        await new Promise((r) => setTimeout(r, 0));
      }
    })().finally(() => { this.measuring = null; });
    return this.measuring;
  }

  /** Measure one sample now (again, even if it has traits). Null when its audio is not in this browser. */
  async measure(id: string): Promise<Traits | null> {
    const used = samplesUsed(this.s.project).has(id);
    const pcm = await getSample(id);
    if (!pcm) return null;
    const traits = characterise(pcm);
    // Unused samples were loaded only to be measured: let their PCM go.
    if (!used) evictSample(id);
    const info = await updateSampleInfo(id, { traits });
    if (info) this.infos.set(id, info);
    return traits;
  }

  /** Traits of a sample, measuring it first if needed. */
  async traits(id: string): Promise<Traits | null> {
    const t = this.infos.get(id)?.traits;
    return t && t.version === TRAITS_VERSION ? t : this.measure(id);
  }

  /** Set what people say about a sample (tags, licence, attribution, source, category) and/or rename it. */
  async describeSample(id: string, about: SampleTags | null, name?: string): Promise<{ ok: true; info: SampleInfo } | Fail> {
    const info = await updateSampleInfo(id, { about, ...(name ? { name } : {}) });
    if (!info) return this.refuse('no such sample in this browser');
    this.infos.set(id, info);
    return { ok: true, info };
  }

  /**
   * An edited copy of a stored sample (trim, snap, fades, normalise, pitch shift keeping the length, reverse), stored
   * and measured like an import; the source is kept. With `into`, the audio clip there switches to the copy.
   */
  async editSample(id: string, ops: EditOps, opts: { name?: string; into?: { track: number; slot: number }; candidate?: { commission: string; candidate: string } } = {}): Promise<EditResult> {
    const src = await getSample(id);
    if (!src) return this.refuse('the sample is not on this machine');
    const how = describeOps(ops);
    let out: Float32Array;
    try { out = await applyEdits(src, ops, async (pcm, r) => (await stretchPcm(pcm, r)).pcm); } catch (e) { return this.refuse(`edit failed: ${errText(e)}`); }
    if (out.length < 2) return this.refuse('the edit left nothing (all silence?)');
    const from = this.infos.get(id);
    // Generated audio keeps its provenance through edits, with the edit added to its history.
    const generated = from?.generated ? { ...from.generated, content_hash: await sampleId(out), processing_history: [...from.generated.processing_history, { op: how, at: new Date().toISOString(), from: id }] } : undefined;
    const put = await putSample(out, opts.name ?? `${from?.name ?? 'sample'} (${how})`.slice(0, 64), { editOf: { from: id, how }, ...(from?.about ? { about: from.about } : {}), ...(generated ? { generated } : {}), ...(opts.candidate ? { candidate: opts.candidate } : {}) });
    if (!put.ok) return this.refuse(put.reason);
    this.infos.set(put.id, put.info);
    await this.measure(put.id);
    if (opts.into) {
      const c = this.s.project.tracks[opts.into.track]?.slots[opts.into.slot];
      if (c?.audio) {
        const frames = out.length >> 1;
        const next = { ...c, audio: { ...c.audio, sample: put.id, start: 0, frames } };
        const { stretched: _s, ...audio } = next.audio;
        this.s.setClip(opts.into.track, opts.into.slot, patchAudio({ ...next, audio }, {}, this.s.project.bpm, frames));
      }
    }
    return { ok: true, id: put.id, info: this.infos.get(put.id) ?? put.info, existed: put.existed };
  }

  /** Move an audio clip's region off silence and/or onto zero crossings (nothing is copied). */
  async tidyClip(track: number, slot: number, opts: { silence?: boolean; snap?: boolean }): Promise<{ ok: true; start: number; frames: number } | Fail> {
    const c = this.s.project.tracks[track]?.slots[slot];
    if (!c?.audio) return fail('not an audio clip');
    const pcm = await getSample(c.audio.sample);
    if (!pcm) return this.refuse('the sample is not on this machine');
    const r = tidyRegion(pcm, c.audio.start, c.audio.frames, opts);
    const res = this.setAudio(track, slot, { start: r.start, frames: r.frames });
    return res.ok ? { ok: true, ...r } : res;
  }

  /**
   * Give a track's instrument a keymap (null clears it). A track with no instrument gets the sampler; another
   * instrument is replaced only with `replace` (its notes then play the samples).
   */
  setKeymap(track: number, keymap: Keymap | null, opts: { replace?: boolean; label?: string } = {}): MapResult {
    const t = this.s.project.tracks[track];
    if (!t) return this.refuse(`there is no track ${track + 1}`);
    let sampler: 'keep' | 'add' | 'replace' = 'keep';
    if (!t.instrument) sampler = 'add';
    else if (t.instrument.kind !== SAMPLER && !this.s.studio.helloOfKind(t.instrument.kind)?.samples) {
      if (!opts.replace) return this.refuse(`${t.name} plays ${t.instrument.kind}, which does not play samples: pass replace to swap in the sampler`);
      sampler = 'replace';
    }
    if (keymap && keymap.zones.length === 0) keymap = null;
    const km = keymap ? normalizeKeymap(keymap) : null;
    this.s.edit((p) => {
      const q = sampler === 'keep' ? p : withSampler(p, track);
      return { ...q, tracks: q.tracks.map((x, i) => {
        if (i !== track || !x.instrument) return x;
        const { keymap: _k, ...ref } = x.instrument;
        return { ...x, instrument: km ? { ...ref, keymap: km } : ref };
      }) };
    }, { devices: sampler !== 'keep', label: opts.label ?? (km ? `keymap ${t.name} · ${km.zones.length} zones` : `clear keymap ${t.name}`) });
    return { ok: true, track, keymap: km ?? { zones: [] }, sampler };
  }

  /**
   * Build a keymap from stored samples and give it to a track: `pitched` by detected root (velocity layers by
   * loudness, round robin within a layer), `kit` one key each from `base`, `single` one sample over every key.
   */
  async mapSamples(track: number, ids: readonly string[], mode: MapMode, opts: { base?: number; spread?: number; layerDb?: number; layers?: boolean; root?: number; replace?: boolean; add?: boolean } = {}): Promise<MapResult> {
    if (!ids.length) return this.refuse('no samples to map');
    const items: AutoSample[] = [];
    const unpitched: string[] = [];
    for (const id of ids) {
      const info = this.infos.get(id) ?? (await sampleInfo(id));
      if (!info) return this.refuse(`no sample ${id.slice(7, 19)} in this browser`);
      const t = await this.traits(id);
      const level = t?.lufs ?? t?.peak_dbfs ?? null;
      let root: number | null = null;
      if (mode === 'single') root = opts.root ?? (t?.pitch_confidence !== undefined && t.pitch_confidence >= 0.8 ? t.root : null) ?? 60;
      else if (mode === 'pitched') { root = t && t.root !== null && t.pitch_confidence >= 0.6 ? t.root : null; if (root === null) unpitched.push(info.name); }
      items.push({ sample: id, frames: info.frames, root, level, ...(mode !== 'kit' && t?.cents ? { tune: t.cents } : {}) });
    }
    if (mode === 'pitched' && unpitched.length) return this.refuse(`no clear pitch in ${unpitched.join(', ')}: map them as a kit, or set root yourself`);
    let km: Keymap;
    if (mode === 'single') {
      const x = items[0]!;
      km = normalizeKeymap({ zones: items.map((s) => ({ sample: s.sample, frames: s.frames, root: x.root!, lo: 0, hi: 127, ...(s.tune ? { tune: s.tune } : {}) })) });
    } else km = autoKeymap(items, { base: opts.base, spread: opts.spread, layerDb: opts.layerDb, layers: opts.layers });
    if (opts.add) {
      const have = this.s.project.tracks[track]?.instrument?.keymap?.zones ?? [];
      km = { ...km, zones: [...have, ...km.zones] };
    }
    return this.setKeymap(track, km, { replace: opts.replace, label: `map ${ids.length} sample${ids.length === 1 ? '' : 's'} · ${mode}` });
  }
}
