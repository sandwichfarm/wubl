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
import { audioBars, guessBpm, MAX_SAMPLE_FRAMES, PPQ, resample, SAMPLE_RATE as STORE_RATE, SCENES, TICKS_PER_BAR, type Clip, type Project } from '@wubl/engine';
import type { Store } from './state.svelte.ts';
import { bounceTarget, clipName, findClip, needsStretch, stretchReady, newAudioClip, patchAudio, placeAudioClip, samplesUsed, sliceClip, slicePoints, stretchRatio, withStretched, type AudioPatch, type BounceWhat, type SliceMode } from './audio-clips.ts';
import { decodeAudioFile, deleteSampleBytes, getSample, listSamples, onSamplesChanged, putSample, regionMono, sampleInfo, sampleUsage, type SampleInfo } from './samples.ts';
import { stretchPcm } from './audio/stretcher.ts';
import { SAMPLE_RATE } from './audio/studio.ts';
import type { RenderWhat } from './audio/studio.ts';

export type Fail = { readonly ok: false; readonly reason: string; /** The clip or tempo changed meanwhile (a stretch): worth another go. */ readonly superseded?: true };
export type PlaceResult = { readonly ok: true; readonly track: number; readonly slot: number; readonly clip: string; readonly sample: string; readonly sampler: 'keep' | 'add' | 'replace' } | Fail;
export type StretchResult = { readonly ok: true; readonly sample: string; readonly bpm: number; readonly lengthTicks: number } | Fail;
export type SliceResult = { readonly ok: true; readonly slices: number } | Fail;
export type BounceResult = (PlaceResult & { readonly ok: true; readonly frames: number; readonly seconds: number }) | Fail;

/** A take being recorded: `waiting` for the launch quantum, `recording`, then `finishing` until the stop quantum. */
export interface TakeState {
  readonly track: number;
  readonly slot: number;
  readonly phase: 'waiting' | 'recording' | 'finishing';
  /** Seconds recorded so far (from the start quantum). */
  readonly seconds: number;
}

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
    track: number; slot: number; startFrame: number; stopFrame: number | null; base: number | null; frames: number;
    chunks: Float32Array[]; done: Promise<PlaceResult>; resolve: (r: PlaceResult) => void; timer: number;
  } | null = null;
  private takeCount = 0;

  constructor(private readonly s: Store) {
    onSamplesChanged(() => void this.refreshSamples());
    // A loaded song may have warped clips waiting for a stretch: look once the store is read.
    void this.refreshSamples().then(() => { this.samplesLoaded = true; this.projectChanged(); });
  }

  /** Whether a sample's bytes are stored (true until the store has been read). */
  readonly have = (id: string): boolean => !this.samplesLoaded || this.infos.has(id);

  async refreshSamples(): Promise<void> {
    const all = await listSamples();
    this.infos = new Map(all.map((x) => [x.id, x]));
    this.s.samples = all.filter((x) => !x.derived);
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
      return this.refuse(`${c?.name ?? 'a clip'} uses this sample`);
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

  async sliceClip(track: number, slot: number, mode: SliceMode): Promise<SliceResult> {
    const c = this.s.project.tracks[track]?.slots[slot];
    if (!c?.audio) return fail('not an audio clip');
    let mono: Float32Array | undefined;
    if (mode === 'transients') {
      const pcm = await getSample(c.audio.sample);
      if (!pcm) return this.refuse('the sample is not on this machine');
      mono = regionMono(pcm, c.audio.start, c.audio.frames);
    }
    const pts = slicePoints(c, mode, mono);
    if (typeof pts === 'string') return this.refuse(pts);
    const now = findClip(this.s.project, c.id);
    if (!now?.clip.audio || now.clip.audio.sample !== c.audio.sample || now.clip.audio.frames !== c.audio.frames) return fail('the clip changed while slicing');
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

  /** Frames per tick at the song tempo now (tempo changes during a take are not followed). */
  private framesPerTick(): number { return (SAMPLE_RATE * 60) / (this.s.studio.scheduler.bpm * PPQ); }

  /** The audible frame of the next launch quantum (now, when stopped). */
  private quantumFrame(): number {
    const sch = this.s.studio.scheduler;
    const f = this.s.studio.audio.position();
    const tick = sch.tickAtFrame(f);
    if (tick === null) return f;
    const q = this.s.project.launchQuantum;
    const next = Math.ceil(tick / q - 1e-9) * q;
    return Math.round(f + (next - tick) * this.framesPerTick());
  }

  /**
   * Record the live input into an empty slot (default: the armed or selected track, the first empty slot from
   * the selected row). Playing: starts at the next launch quantum. Stopped: starts the transport and records from
   * its first frame. Resolves once capture is set up; `takeDone` resolves with the new clip after `stopTake`.
   *
   * Timing: chunks are placed by the audible frame when the first one arrives, then counted; input latency is
   * not compensated (a take can sit a few ms late).
   */
  async recordTake(track = this.s.armed ?? this.s.track, slot?: number): Promise<{ ok: true; track: number; slot: number } | Fail> {
    if (this.rec) return this.refuse('already recording a take');
    if (this.s.studio.exporting) return this.refuse('busy rendering');
    const t = this.s.project.tracks[track];
    if (!t) return fail(`there is no track ${track + 1}`);
    let at = slot ?? -1;
    if (slot === undefined) for (let k = 0; k < SCENES && at < 0; k++) { const r = (this.s.scene + k) % SCENES; if (!t.slots[r]) at = r; }
    if (at < 0) return this.refuse(`${t.name} has no empty clip slot`);
    if (t.slots[at]) return this.refuse(`slot ${at + 1} of ${t.name} is not empty`);
    if (this.s.live !== 'on' && !(await this.s.armLive())) return this.refuse(this.s.liveError || 'no live input: allow the microphone');
    if (this.rec) return this.refuse('already recording a take');
    const sch = this.s.studio.scheduler;
    let startFrame: number;
    if (sch.playing) startFrame = this.quantumFrame();
    else { startFrame = sch.frontier; this.s.togglePlay(); }
    let resolve!: (r: PlaceResult) => void;
    const done = new Promise<PlaceResult>((r) => { resolve = r; });
    this.rec = { track, slot: at, startFrame, stopFrame: null, base: null, frames: 0, chunks: [], done, resolve, timer: 0 };
    this.s.take = { track, slot: at, phase: 'waiting', seconds: 0 };
    this.s.studio.liveTap = (data) => this.onChunk(data);
    return { ok: true, track, slot: at };
  }

  private onChunk(data: Float32Array): void {
    const r = this.rec;
    if (!r) return;
    const n = data.length >> 1;
    if (r.base === null) r.base = this.s.studio.audio.position() - n;
    r.chunks.push(data.slice());
    r.frames += n;
    const end = r.base + r.frames;
    const secs = Math.max(0, end - r.startFrame) / SAMPLE_RATE;
    const phase = r.stopFrame !== null ? 'finishing' : end > r.startFrame ? 'recording' : 'waiting';
    if (Math.floor(secs * 10) !== Math.floor((this.s.take?.seconds ?? 0) * 10) || phase !== this.s.take?.phase) this.s.take = { track: r.track, slot: r.slot, phase, seconds: secs };
    if (r.stopFrame !== null ? end >= r.stopFrame : end - r.startFrame >= MAX_SAMPLE_FRAMES * (SAMPLE_RATE / STORE_RATE)) {
      if (r.stopFrame === null) r.stopFrame = end;
      void this.finishTake();
    }
  }

  /**
   * Stop the take at the next launch quantum (`now`: at once, e.g. the transport stopped). Stopped before it
   * started, nothing is kept. Resolves with the new clip.
   */
  stopTake(now = false): Promise<PlaceResult> {
    const r = this.rec;
    if (!r) return Promise.resolve(fail('not recording'));
    if (r.stopFrame !== null) return r.done;
    const playing = this.s.studio.scheduler.playing;
    r.stopFrame = Math.max(r.startFrame, now || !playing ? this.s.studio.audio.position() : this.quantumFrame());
    this.s.take = { track: r.track, slot: r.slot, phase: 'finishing', seconds: this.s.take?.seconds ?? 0 };
    // If the input stalls, finish with what arrived.
    const wait = Math.max(0, (r.stopFrame - this.s.studio.audio.position()) / SAMPLE_RATE) * 1000 + 1500;
    r.timer = window.setTimeout(() => void this.finishTake(), wait);
    if (r.base !== null && r.base + r.frames >= r.stopFrame) void this.finishTake();
    return r.done;
  }

  private async finishTake(): Promise<void> {
    const r = this.rec;
    if (!r) return;
    this.rec = null;
    clearTimeout(r.timer);
    this.s.studio.liveTap = null;
    this.s.take = null;
    const stop = r.stopFrame ?? (r.base ?? 0) + r.frames;
    const from = Math.max(0, r.startFrame - (r.base ?? r.startFrame));
    const to = Math.min(r.frames, stop - (r.base ?? r.startFrame));
    if (to - from < SAMPLE_RATE * 0.05) { r.resolve(fail('the take was too short (or no input arrived)')); return; }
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
    if (this.s.project.tracks[r.track]?.slots[r.slot]) { r.resolve(this.refuse(`slot ${r.slot + 1} filled while recording: the take is in the BROWSER`)); return; }
    const bpm = this.s.project.bpm;
    const clip = newAudioClip(name, { sample: put.id, start: 0, frames: out.length >> 1, gain: 0, bpm }, bpm);
    const res = this.commit(r.track, r.slot, clip, `record ${name}`);
    // Like a looper: the take plays on from the next quantum when the transport runs.
    if (res.ok && this.s.studio.scheduler.playing) this.s.studio.scheduler.launch(res.track, res.slot);
    r.resolve(res);
  }

  // ------------------------------------------------------------ bounce

  /**
   * Bounce to audio: render offline (the export renderer), store the result, and put it in an empty slot as an
   * audio clip (the sampler rules apply there). Live playback stops while it renders.
   */
  async bounce(o: BounceOptions): Promise<BounceResult> {
    const p = this.s.project;
    if (this.s.studio.exporting) return this.refuse('busy rendering');
    let what: RenderWhat;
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
      what = [{ row: slot, bars: Math.max(1, Math.ceil(c.lengthTicks / TICKS_PER_BAR)) }];
      label = `bounce ${c.name}`;
    } else if (o.what === 'scene') {
      if (!p.tracks.some((t) => t.slots[row])) return this.refuse(`scene ${row + 1} is empty`);
      what = [{ row, bars: this.s.sceneBars(row) }];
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
      pcm = toStore(r.pcm[0]!.slice());
      body = Math.round(r.bodyFrames * (STORE_RATE / r.sampleRate));
    } catch (e) {
      return this.refuse(`bounce failed: ${errText(e)}`);
    } finally {
      this.s.exportProgress = null;
    }
    const put = await putSample(pcm, label.replace(/^bounce /, 'BOUNCE '));
    if (!put.ok) return this.refuse(put.reason);
    this.infos.set(put.id, put.info);
    const frames = pcm.length >> 1;
    const bpm = this.s.project.bpm;
    const clip = newAudioClip(clipName(label.replace(/^bounce /, '')), { sample: put.id, start: 0, frames, gain: 0, bpm }, bpm, { lengthTicks: audioBars(body, bpm) * TICKS_PER_BAR });
    // The project may have moved on while rendering: check the target again.
    const again = bounceTarget(this.s.project, row, o.into ?? target);
    if (typeof again === 'string') return this.refuse(`${again}: the bounce is in the BROWSER`);
    const res = this.commit(again.track, again.slot, clip, label);
    return res.ok ? { ...res, frames, seconds: frames / STORE_RATE } : res;
  }
}
