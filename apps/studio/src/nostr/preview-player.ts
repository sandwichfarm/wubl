import { MASTER_CHAIN, MAX_SAMPLE_FRAMES, outputOf, projectGains, RETURN_A, RING_RETURNS, SAMPLE_RATE, type Clip, type Project } from '@wubl/engine';
import { RENDER_REASON } from '../live-render.ts';
import type { Store } from '../state.svelte.ts';

export interface PreviewInstrument {
  id: string;
  track: number;
  label: string;
  drums: boolean;
  disabled?: string;
}

/** Follow the local mix, including solo, group faders and pre-fader sends. Never unmute a song to play a preview. */
function audible(project: Project, track: number, gains: ReturnType<typeof projectGains>): boolean {
  if ((project.masterVolume ?? 0) <= -70) return false;
  const open = (i: number) => !!(gains.rings[2 * i] || gains.rings[2 * i + 1]);
  for (let i = track; i !== MASTER_CHAIN; i = outputOf(project, i)) {
    for (let r = 0; r < RING_RETURNS; r++) if (gains.sends[i * RING_RETURNS + r] && open(RETURN_A + r)) return true;
    if (!open(i)) return false;
  }
  return true;
}

/** One option per local instance. Two tracks carrying the same kind can sound entirely different. */
export function previewInstruments(store: Pick<Store, 'project' | 'track' | 'info'>): PreviewInstrument[] {
  const options: PreviewInstrument[] = [], gains = projectGains(store.project);
  store.project.tracks.forEach((t, track) => {
    const ref = t.instrument;
    if (!ref || t.group || t.frozen) return;
    const info = store.info(ref);
    const name = info?.hello?.name ?? ref.kind;
    const label = [String(track + 1).padStart(2, '0'), t.name, ...(t.name.toLowerCase() === name.toLowerCase() ? [] : [name])].join(' · ');
    const disabled = info?.status === 'stopped' ? 'Module stopped' : !info?.hello || info.status === 'loading' ? 'Module loading'
      : ref.bypass ? 'Module bypassed' : !audible(store.project, track, gains) ? 'Track inaudible in this mix' : undefined;
    const option = { id: ref.id, track, label, drums: !!info?.hello?.voices?.length, disabled };
    if (store.track === track) options.unshift(option);
    else options.push(option);
  });
  return options;
}

interface Playback {
  progress(): number;
  stop(): void;
  seek?(offset: number): void;
  /** Only sample playback can pause: it keeps its decoded buffer and continues from the same place. */
  pause?(): void;
  resume?(): void;
  paused?(): boolean;
}

/** AudioBufferSourceNodes are single-use. A seek replaces only the node and keeps the buffer. */
function playFrom(ctx: AudioContext, buffer: AudioBuffer, offset: number, done: () => void): Playback {
  const source = ctx.createBufferSource(), level = ctx.createGain();
  source.buffer = buffer;
  source.connect(level);
  level.connect(ctx.destination);
  const start = ctx.currentTime, at = Math.min(buffer.length - 1, Math.max(0, Math.round(buffer.length * offset))) / SAMPLE_RATE;
  // Seek and stop can land on any sample. Smooth those cuts, leaving the original attack intact.
  const end = start + buffer.duration - at, fade = Math.min(0.003, (end - start) / 4);
  if (at > 0) level.gain.setValueAtTime(0, start).linearRampToValueAtTime(1, start + fade);
  level.gain.setValueAtTime(1, end - fade).linearRampToValueAtTime(0, end);
  let stopped = false;
  const disconnect = () => { source.onended = null; source.disconnect(); level.disconnect(); };
  source.onended = () => { disconnect(); if (!stopped) done(); };
  try { source.start(start, at); } catch (e) { disconnect(); throw e; }
  return {
    progress: () => (Math.max(0, ctx.currentTime - start - (ctx.outputLatency || 0)) + at) / buffer.duration,
    stop: () => {
      stopped = true;
      const now = ctx.currentTime, value = level.gain.value;
      level.gain.cancelScheduledValues(now).setValueAtTime(value, now).linearRampToValueAtTime(0, now + fade);
      source.stop(now + fade);
    },
  };
}

/** One sample's pass over a kept buffer. Pausing stops only the node; the position waits for resume or seek. */
function samplePass(ctx: AudioContext, buffer: AudioBuffer, offset: number, finish: () => void, fail: (e: unknown) => void): Playback {
  let active: Playback | undefined = playFrom(ctx, buffer, offset, finish), held = 0;
  const start = (value: number) => {
    try { active = playFrom(ctx, buffer, value, finish); }
    catch (e) { fail(e); }
  };
  return {
    progress: () => active?.progress() ?? held,
    stop: () => { active?.stop(); finish(); },
    seek: value => {
      if (!active) { held = Math.min(1, Math.max(0, value)); return; }
      active.stop();
      start(value);
    },
    pause: () => {
      if (!active) return;
      held = Math.min(1, Math.max(0, active.progress()));
      active.stop();
      active = undefined;
    },
    resume: () => { if (!active) start(held); },
    paused: () => !active,
  };
}

/** At most one preview per Discover window. Play promises settle on stop as well as natural completion. */
export class PreviewPlayer {
  private current?: Playback;
  private generation = 0;
  private disposed = false;
  private ownContext?: AudioContext;

  constructor(private readonly store: Store) {}

  get playing(): boolean { return !!this.current && !this.current.paused?.(); }
  get paused(): boolean { return !!this.current?.paused?.(); }
  get progress(): number { return Math.min(1, Math.max(0, this.current?.progress() ?? 0)); }

  /** Seek an active sample in place, keeping its playback promise and avoiding another worker read. */
  seekAudio(offset: number): boolean {
    if (!this.current?.seek || !Number.isFinite(offset)) return false;
    this.current.seek(offset);
    return true;
  }

  /** Pause or resume the active sample in place, keeping its playback promise. False when nothing can. */
  pause(): boolean {
    if (!this.current?.pause) return false;
    this.current.pause();
    return true;
  }

  resume(): boolean {
    if (!this.current?.resume) return false;
    this.current.resume();
    return true;
  }

  stop(): void {
    this.generation++;
    this.current?.stop();
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    void this.ownContext?.close().catch(() => {});
    this.ownContext = undefined;
  }

  /** Call in the click handler, before awaiting the worker. The desktop backend has no Web Audio context. */
  async prepareAudio(): Promise<void> {
    if (this.disposed) return;
    if (this.store.studio.ctx) await this.store.studio.resume();
    else {
      this.ownContext ??= new AudioContext({ sampleRate: SAMPLE_RATE });
      await this.ownContext.resume();
    }
  }

  /** Play verified planar stereo at 48 kHz. The worker has already separated and bounded both channels. */
  async playAudio(pcm: Float32Array, offset = 0): Promise<void> {
    this.stop();
    const generation = this.generation, frames = pcm.length / 2;
    if (!frames || !Number.isInteger(frames) || frames > MAX_SAMPLE_FRAMES || !Number.isFinite(offset) ||
        !(pcm.buffer instanceof ArrayBuffer)) throw new Error('Invalid sample preview');
    await this.prepareAudio();
    if (this.disposed || generation !== this.generation) return;
    const ctx = this.store.studio.ctx ?? this.ownContext!;
    const buffer = ctx.createBuffer(2, frames, SAMPLE_RATE);
    // Keep multi-minute takes from blocking the live scheduler. Each copy is at most 1 MiB.
    let mark = performance.now();
    for (let channel = 0; channel < 2; channel++) {
      for (let i = 0; i < frames; i += 262144) {
        const bytes = pcm.byteOffset + 4 * (channel * frames + i);
        buffer.copyToChannel(new Float32Array(pcm.buffer, bytes, Math.min(262144, frames - i)), channel, i);
        if (performance.now() - mark > 3) {
          await new Promise(resolve => setTimeout(resolve, 0));
          if (generation !== this.generation) return;
          mark = performance.now();
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      const finish = () => { this.current = undefined; resolve(); };
      this.current = samplePass(ctx, buffer, offset, finish, e => { this.current = undefined; reject(e); });
    });
  }

  /** Queue on the live scheduler, bypassing record/step entry. The UI only polls the audible position. */
  async playNotes(id: string, clip: Pick<Clip, 'notes' | 'lengthTicks'>, bpm?: number): Promise<void> {
    this.stop();
    if (this.disposed) return;
    const generation = this.generation, studio = this.store.studio;
    await studio.resume();
    if (generation !== this.generation) return;
    const check = () => {
      if (studio.exporting) return RENDER_REASON;
      if (!studio.audio.running || studio.audioError || studio.audioRestarting) return 'The audio engine is unavailable';
      const info = studio.deviceInfo(id);
      if (!info?.hello || info.status === 'loading' || info.status === 'stopped') return 'Choose a loaded instrument';
    };
    const option = previewInstruments(this.store).find(o => o.id === id);
    if (!option) throw new Error('Choose a loaded instrument');
    const error = option.disabled ?? check();
    if (error) throw new Error(error);
    const p = studio.scheduler.previewNotes(option.track, clip, bpm);
    const progress = () => p.start === undefined ? 0 : (studio.audio.position() - p.start) / p.frames;
    await new Promise<void>((resolve, reject) => {
      const finish = (reason?: string) => {
        clearInterval(timer);
        p.stop();
        this.current = undefined;
        if (reason) reject(new Error(reason)); else resolve();
      };
      const timer = setInterval(() => {
        const reason = check();
        if (reason || p.cancelled || progress() >= 1) finish(reason);
      }, 30);
      this.current = { progress, stop: finish };
    });
  }
}
