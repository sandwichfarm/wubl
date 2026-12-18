/// <reference lib="es2023" />
/**
 * The realtime mixer. Runs in the AudioWorkletGlobalScope.
 *
 * Each track has a ring addressed by absolute sample frame (frame % RING), so a
 * late or missing block can never shift later audio; it only leaves silence,
 * which is counted as a starved quantum for that track. The worklet's
 * `currentFrame` is the shell's only clock; it is posted every CLOCK_QUANTA.
 */
import { clickFrames, clickSample, mixInto, peakOf, RINGS } from '@wubl/engine/mix';

declare const currentFrame: number;
declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(); }

const Q = 128;
const LISTEN_FRAMES = 512;
const LISTEN_BLOCKS = Math.ceil(12 * 48000 / LISTEN_FRAMES);
const RING = 1 << 16;
const CLOCK_QUANTA = 4; // clock every 512 frames
const METER_QUANTA = 8; // meters every 1024 frames (~47 Hz at 48 kHz)

type InMsg =
  | { t: 'blk'; track: number; t0: number; data: Float32Array }
  /** `direct`: per ring, 1 = summed here with its gains, 0 = metered only (the shell summed it into another ring). */
  | { t: 'gains'; gains: Float32Array; master: number; direct?: ArrayLike<number> }
  | { t: 'listen'; id: number; track: number | null; frame: number; blocks: number }
  | { t: 'flush' }
  | { t: 'tracks'; n: number }
  | { t: 'expect'; on: boolean }
  | { t: 'quiet'; until: number; reset?: boolean }
  /** Metronome click starting at absolute frame `at`, added after the master gain. */
  | { t: 'click'; at: number; accent: boolean };

class Mixer extends AudioWorkletProcessor {
  private n = RINGS;
  /** Per ring: summed (1) or metered only (0). */
  private direct = new Uint8Array(RINGS).fill(1);
  /** Rings are allocated on their first block: most of the layout is unused capacity. */
  private rings: (Float32Array | null)[] = [];
  private front: Float64Array = new Float64Array(0);
  private gains: Float32Array = new Float32Array(0);
  private master = 1;
  private peaks: Float32Array = new Float32Array(0);
  private masterPeak = new Float32Array(2);
  private starved: Uint32Array = new Uint32Array(0);
  /** Whether a track is expected to deliver (has an instrument). Silence on others is not starvation. */
  private expecting: Uint8Array = new Uint8Array(0);
  private quanta = 0;
  private mixBuf = new Float32Array(Q * 2);
  private running = true;
  /** Frames before this are an intentional gap (after an export or a skip): silence there is not starvation. */
  private quietUntil = 0;
  /** Pending and sounding metronome clicks, by start frame (deduplicated). */
  private clicks: { at: number; accent: boolean }[] = [];
  private readonly clickLen = clickFrames(sampleRate);
  private listening: (Extract<InMsg, { t: 'listen' }> & { data: Float32Array; raw: boolean }) | null = null;

  constructor() {
    super();
    this.alloc(RINGS);
    this.port.onmessage = (e: MessageEvent<InMsg | { t: 'expectTracks'; mask: number[] }>) => this.onMsg(e.data);
  }

  private alloc(n: number): void {
    this.n = n;
    this.rings = Array.from({ length: n }, () => null);
    this.front = new Float64Array(n).fill(-1);
    this.gains = new Float32Array(n * 2).fill(0);
    this.peaks = new Float32Array(n);
    this.starved = new Uint32Array(n);
    this.expecting = new Uint8Array(n);
  }

  private onMsg(m: InMsg | { t: 'expectTracks'; mask: number[] }): void {
    switch (m.t) {
      case 'listen':
        this.listening = m.blocks > 0 && m.blocks <= LISTEN_BLOCKS && (m.track === null || (m.track >= 0 && m.track < this.n))
          ? { ...m, frame: Math.ceil(Math.max(currentFrame, m.frame) / LISTEN_FRAMES) * LISTEN_FRAMES, data: new Float32Array(LISTEN_FRAMES * 2), raw: false }
          : null;
        break;
      case 'flush':
        this.listening = null;
        this.front.fill(-1);
        for (const ring of this.rings) ring?.fill(0);
        this.clicks.length = 0;
        break;
      case 'tracks': this.alloc(m.n); break;
      case 'gains':
        this.gains = m.gains;
        this.master = m.master;
        for (let i = 0; i < this.direct.length; i++) this.direct[i] = m.direct ? (m.direct[i] ? 1 : 0) : 1;
        break;
      case 'expectTracks': m.mask.forEach((v, i) => { if (i < this.n) this.expecting[i] = v ? 1 : 0; }); break;
      case 'blk': this.write(m.track, m.t0, m.data); break;
      // Quiet windows only extend, unless explicitly reset (end of an export), so overlapping callers cannot cut each other short.
      case 'quiet': this.quietUntil = m.reset ? m.until : Math.max(this.quietUntil, m.until); break;
      case 'click':
        if (m.at + this.clickLen <= currentFrame || this.clicks.some((c) => c.at === m.at) || this.clicks.length >= 64) break;
        this.clicks.push({ at: m.at, accent: m.accent });
        break;
    }
  }

  private write(track: number, t0: number, data: Float32Array): void {
    if (track < 0 || track >= this.n) return;
    const ring = this.rings[track] ?? (this.rings[track] = new Float32Array(RING * 2));
    const frames = data.length >> 1;
    const now = currentFrame;
    if (t0 + frames <= now) return; // entirely late: already counted as starved
    let f = this.front[track]!;
    // A gap (a skipped block) is zeroed so stale ring contents never play.
    if (f >= 0 && t0 > f) {
      const gap = Math.min(RING, t0 - f);
      for (let i = 0; i < gap; i++) { const p = ((f + i) % RING) * 2; ring[p] = 0; ring[p + 1] = 0; }
    }
    let p = t0 % RING;
    for (let i = 0; i < frames; i++) {
      ring[p * 2] = data[i * 2]!;
      ring[p * 2 + 1] = data[i * 2 + 1]!;
      if (++p === RING) p = 0;
    }
    if (t0 + frames > f) f = t0 + frames;
    this.front[track] = f;
  }

  private clickBuf = new Float32Array(Q);
  private clickDirty = false;

  /** Render the clicks overlapping [now, now + Q) into `clickBuf`; drop finished ones. */
  private addClicks(now: number): void {
    const buf = this.clickBuf;
    buf.fill(0);
    this.clickDirty = true;
    let w = 0;
    for (const c of this.clicks) {
      const a = Math.max(0, c.at - now);
      const b = Math.min(Q, c.at + this.clickLen - now);
      for (let i = a; i < b; i++) buf[i] = buf[i]! + clickSample(now + i - c.at, c.accent, sampleRate);
      if (c.at + this.clickLen > now + Q) this.clicks[w++] = c;
    }
    this.clicks.length = w;
  }

  private captureOutput(now: number, left: Float32Array, right: Float32Array): void {
    const capture = this.listening;
    if (!capture || now < capture.frame) return;
    const i0 = now - capture.frame;
    const t = capture.track;
    if (t === null) {
      for (let i = 0; i < Q; i++) {
        capture.data[(i0 + i) * 2] = left[i]!;
        capture.data[(i0 + i) * 2 + 1] = right[i]!;
      }
    } else {
      const ring = this.rings[t];
      const covered = Math.max(0, Math.min(Q, this.front[t]! - now));
      capture.raw = !this.direct[t];
      if (ring) {
        const gl = capture.raw ? 1 : (this.gains[t * 2] ?? 0);
        const gr = capture.raw ? 1 : (this.gains[t * 2 + 1] ?? 0);
        for (let i = 0; i < covered; i++) {
          const from = ((now + i) % RING) * 2;
          capture.data[(i0 + i) * 2] = ring[from]! * gl;
          capture.data[(i0 + i) * 2 + 1] = ring[from + 1]! * gr;
        }
      }
    }
    if (i0 + Q !== LISTEN_FRAMES) return;
    const { frame, id, data, raw } = capture;
    this.port.postMessage({ t: 'listen', id, frame, data, raw }, [data.buffer]);
    if (--capture.blocks === 0) this.listening = null;
    else {
      capture.frame += LISTEN_FRAMES;
      capture.data = new Float32Array(LISTEN_FRAMES * 2);
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (!out || out.length < 2) return this.running;
    const L = out[0]!; const R = out[1]!;
    const now = currentFrame;
    const mix = this.mixBuf;
    mix.fill(0);
    const off = now % RING;
    for (let t = 0; t < this.n; t++) {
      const f = this.front[t]!;
      const ring = this.rings[t];
      const covered = f < 0 ? 0 : Math.max(0, Math.min(Q, f - now));
      // Only a track that has delivered before can starve; a device that never delivers is the watchdog's job.
      if (covered < Q && this.expecting[t] && f >= 0 && now >= this.quietUntil) this.starved[t]!++;
      if (covered === 0 || !ring) continue;
      let pk: number;
      const gl = this.gains[t * 2] ?? 0; const gr = this.gains[t * 2 + 1] ?? 0;
      // A ring the shell has already summed elsewhere (into a group, or the master ring) is only metered.
      if (!this.direct[t]) {
        pk = off + covered <= RING ? peakOf(ring, off, covered, gl, gr)
          : Math.max(peakOf(ring, off, RING - off, gl, gr), peakOf(ring, 0, covered - (RING - off), gl, gr));
      } else if (off + covered <= RING) {
        pk = mixInto(mix, 0, ring, off, covered, gl, gr);
      } else {
        const k = RING - off;
        pk = Math.max(mixInto(mix, 0, ring, off, k, gl, gr), mixInto(mix, k, ring, 0, covered - k, gl, gr));
      }
      if (pk > this.peaks[t]!) this.peaks[t] = pk;
    }
    const g = this.master;
    if (this.clicks.length > 0) this.addClicks(now);
    else if (this.clickDirty) { this.clickBuf.fill(0); this.clickDirty = false; }
    let pl = this.masterPeak[0]!; let pr = this.masterPeak[1]!;
    for (let i = 0; i < Q; i++) {
      const l = mix[i * 2]! * g + this.clickBuf[i]!; const r = mix[i * 2 + 1]! * g + this.clickBuf[i]!;
      L[i] = l > 1 ? 1 : l < -1 ? -1 : l;
      R[i] = r > 1 ? 1 : r < -1 ? -1 : r;
      const al = l < 0 ? -l : l; const ar = r < 0 ? -r : r;
      if (al > pl) pl = al;
      if (ar > pr) pr = ar;
    }
    this.captureOutput(now, L, R);
    this.masterPeak[0] = pl; this.masterPeak[1] = pr;
    this.quanta++;
    if (this.quanta % CLOCK_QUANTA === 0) this.port.postMessage({ t: 'clock', frame: now + Q });
    if (this.quanta % METER_QUANTA === 0) {
      this.port.postMessage({ t: 'meters', frame: now + Q, peaks: Array.from(this.peaks), master: [pl, pr], starved: Array.from(this.starved) });
      this.peaks.fill(0);
      this.masterPeak.fill(0);
    }
    return this.running;
  }
}

registerProcessor('wubl-mixer', Mixer);
