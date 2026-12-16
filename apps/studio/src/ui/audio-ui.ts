/**
 * Audio workflows in the UI (issue #25): file drops and the FILE › Import sample… picker, and waveform peaks.
 * The work itself is the store's (importSample, placeSample…); this only gets files to it and draws.
 */
import type { Store } from '../state.svelte.ts';
import { getSample } from '../samples.ts';

const AUDIO_EXT = /\.(wav|wave|aif|aiff|aifc|flac|mp3|ogg|oga|opus|m4a|aac|webm)$/i;

/** A drag that carries files from the desktop (their names are unknown until the drop). */
export const carriesFiles = (e: DragEvent): boolean => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');

/** The audio files in a drop (by type or extension). */
export function audioFiles(list: Iterable<File> | null | undefined): File[] {
  return [...(list ?? [])].filter((f) => f.type.startsWith('audio/') || AUDIO_EXT.test(f.name));
}

/**
 * Import files one after another: the first into `target` (default: the selection), each next one a row lower on
 * the track the first landed on. Refusals are flashed by the store. Resolves with the last result's place.
 */
export async function importFiles(store: Store, files: File[], target?: { track: number; slot: number }): Promise<{ track: number; slot: number } | null> {
  if (!files.length) { store.flash('not an audio file: drop a WAV, AIFF, FLAC, MP3 or OGG'); return null; }
  let at = target;
  let last: { track: number; slot: number } | null = null;
  for (const f of files) {
    try {
      const r = await store.importSample(f, at);
      if (!r.ok) break;
      last = { track: r.track, slot: r.slot };
      at = { track: r.track, slot: Math.min(store.project.scenes.length - 1, r.slot + 1) };
    } catch (e) {
      store.flash(e instanceof Error ? e.message : String(e));
      break;
    }
  }
  return last;
}

// ---------------------------------------------------------------- the hidden picker (App owns the input)

let picker: HTMLInputElement | null = null;
let pending: { track: number; slot: number } | undefined;

export function registerPicker(el: HTMLInputElement): void { picker = el; }

/** FILE › Import sample… (⌘I): open the file picker; the files go to `target` (default: the selection). */
export function pickSample(target?: { track: number; slot: number }): void {
  pending = target;
  picker?.click();
}

/** The picker's change handler. */
export function picked(store: Store, input: HTMLInputElement): void {
  const files = [...(input.files ?? [])];
  input.value = '';
  const t = pending;
  pending = undefined;
  if (files.length) void importFiles(store, audioFiles(files), t);
}

// ---------------------------------------------------------------- peaks

/** min/max pairs over the whole sample, both channels: `PEAKS` buckets (fewer for short samples). */
export const PEAKS = 8192;
const peaks = new Map<string, Promise<Float32Array | null>>();

/** A sample's peaks, computed once per sample (chunked, so a ten-minute sample doesn't stall a frame). */
export function peaksOf(id: string): Promise<Float32Array | null> {
  let p = peaks.get(id);
  if (!p) {
    p = (async () => {
      const pcm = await getSample(id);
      if (!pcm) return null;
      const frames = pcm.length >> 1;
      const n = Math.max(1, Math.min(PEAKS, frames));
      const out = new Float32Array(n * 2);
      const per = frames / n;
      const t0 = performance.now();
      let mark = t0;
      for (let b = 0; b < n; b++) {
        let lo = 0;
        let hi = 0;
        const e = Math.min(frames, Math.floor((b + 1) * per));
        for (let f = Math.floor(b * per); f < e; f++) {
          const x = (pcm[f * 2]! + pcm[f * 2 + 1]!) * 0.5;
          if (x < lo) lo = x;
          if (x > hi) hi = x;
        }
        out[b * 2] = lo;
        out[b * 2 + 1] = hi;
        if ((b & 255) === 255 && performance.now() - mark > 8) { await new Promise((r) => setTimeout(r, 0)); mark = performance.now(); }
      }
      return out;
    })();
    peaks.set(id, p);
    p.then((x) => { if (!x) peaks.delete(id); }, () => peaks.delete(id));
  }
  return p;
}

// ---------------------------------------------------------------- sample preview (SAMPLES pane)

let previewCtx: AudioContext | null = null;
let previewing: AudioBufferSourceNode | null = null;

/** Play a stored sample once on its own (not through a track); a second call stops the first. */
export async function previewSample(id: string): Promise<boolean> {
  const pcm = await getSample(id);
  if (!pcm) return false;
  return previewPcm(pcm);
}

/** Play interleaved stereo 48 kHz PCM once (stops the last preview). */
export async function previewPcm(pcm: Float32Array): Promise<boolean> {
  try { previewing?.stop(); } catch { /* already ended */ }
  previewCtx ??= new AudioContext({ sampleRate: 48000 });
  void previewCtx.resume();
  const n = pcm.length >> 1, buf = previewCtx.createBuffer(2, n, 48000);
  const l = buf.getChannelData(0), r = buf.getChannelData(1);
  for (let i = 0; i < n; i++) { l[i] = pcm[i * 2]!; r[i] = pcm[i * 2 + 1]!; }
  const src = previewCtx.createBufferSource();
  src.buffer = buf;
  src.connect(previewCtx.destination);
  src.start();
  previewing = src;
  return true;
}

export function stopPreview(): void { try { previewing?.stop(); } catch { /* ended */ } previewing = null; }
