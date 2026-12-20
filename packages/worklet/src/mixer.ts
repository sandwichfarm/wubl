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

import { SynchronousDsp } from '../../../experiments/dsp-wasm/host/pull.ts';
import { PcmRings, PCM, RING, RING_BLOCKS, BLOCK as LISTEN_FRAMES } from './pcm-rings.ts';
import type { DspCommand, DspEvent } from '../../../experiments/dsp-wasm/host/chain.ts';

declare const currentFrame: number;
declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(); }

const Q = 128;
const LISTEN_BLOCKS = Math.ceil(12 * 48000 / LISTEN_FRAMES);
interface PcmRange { from: number; until: number }
type PcmOwners = Map<number, Map<number, PcmRange>>;
const blockFrame = (frame: number): boolean => Number.isSafeInteger(frame) && frame >= 0 && frame % LISTEN_FRAMES === 0;
const validToken = (token: number): boolean => Number.isSafeInteger(token) && token > 0;
const CLOCK_QUANTA = 4; // clock every 512 frames
const METER_QUANTA = 8; // meters every 1024 frames (~47 Hz at 48 kHz)

type InMsg =
  | DspCommand
  | { t: 'pcmOpen'; track: number; token: number; t0?: number }
  | { t: 'pcmClose'; track: number; token: number; until?: number }
  | { t: 'mixerPort'; port: MessagePort }
  | { t: 'blk'; track: number; t0: number; data: Float32Array }
  /** `direct`: per ring, 1 = summed here with its gains, 0 = metered only (the shell summed it into another ring). */
  | { t: 'gains'; gains: Float32Array; master: number; direct?: ArrayLike<number>; at?: number; preserveRouting?: true }
  | { t: 'expectTracks'; mask: number[]; at?: number }
  | { t: 'listen'; id: number; track: number | null; frame: number; blocks: number }
  | { t: 'flush' }
  | { t: 'tracks'; n: number }
  | { t: 'expect'; on: boolean }
  | { t: 'quiet'; until: number; reset?: boolean }
  /** Metronome click starting at absolute frame `at`, added after the master gain. */
  | { t: 'click'; at: number; accent: boolean };

type Faders = Extract<InMsg, { t:'gains' }>;
interface Cutover { at: number; gains?: Faders; mask?: number[] }

class Mixer extends AudioWorkletProcessor {
  private n = RINGS;
  private dsp?: SynchronousDsp;
  private readonly workerOwners: PcmOwners = new Map();
  private readonly syncOwners: PcmOwners = new Map();
  private pcm!: PcmRings;
  /** Per ring: summed (1) or metered only (0). */
  private direct = new Uint8Array(RINGS).fill(1);
  private gains: Float32Array = new Float32Array(0);
  private master = 1;
  private readonly cutovers: Cutover[] = [];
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
    this.port.onmessage = (e: MessageEvent<InMsg>) => this.onMsg(e.data);
  }

  private alloc(n: number): void {
    this.n = n;
    this.pcm = new PcmRings(n);
    this.gains = new Float32Array(n * 2).fill(0);
    this.peaks = new Float32Array(n);
    this.starved = new Uint32Array(n);
    this.expecting = new Uint8Array(n);
  }

  private setGains(m: Faders) {
    this.gains = m.gains;
    this.master = m.master;
    if (!m.preserveRouting) {
      for (let i = 0; i < this.direct.length; i++) this.direct[i] = m.direct ? (m.direct[i] ? 1 : 0) : 1;
    }
  }

  private expect(mask: number[]) {
    for (let i = 0; i < this.n; i++) this.expecting[i] = mask[i] ? 1 : 0;
  }

  private route(m: Extract<InMsg, { t:'gains' | 'expectTracks' }>) {
    if (m.at !== undefined && !blockFrame(m.at)) return;
    if (m.at !== undefined && m.at > currentFrame) {
      // The window is one PCM ring. Edits to the same block replace that
      // block's cutover without losing any intervening structural changes.
      if (m.at >= currentFrame + RING) return;
      let i = this.cutovers.length;
      while (i > 0 && this.cutovers[i - 1]!.at >= m.at) i--;
      if (this.cutovers[i]?.at !== m.at) this.cutovers.splice(i, 0, { at:m.at });
      if (m.t === 'gains') this.cutovers[i]!.gains = m;
      else this.cutovers[i]!.mask = m.mask;
      return;
    }
    if (m.t === 'expectTracks') this.expect(m.mask);
    else {
      this.setGains(m);
      // A fader move is audible immediately and must survive an earlier
      // structural edit whose already-rendered blocks have yet to play.
      if (m.preserveRouting) for (const edit of this.cutovers) {
        if (edit.gains) { edit.gains.gains = m.gains; edit.gains.master = m.master; }
      }
    }
  }

  private onMsg(m: InMsg): void {
    switch (m.t) {
      case 'pcmOpen': this.openWorker(m); break;
      case 'pcmClose': this.closeWorker(m); break;
      case 'mixerPort': this.attachMixerPort(m.port); break;
      case 'dspOpen': case 'dspBlock': case 'dspLive': case 'dspClose': this.commandDsp(m); break;
      case 'listen': this.startListening(m); break;
      case 'flush': this.flush(); break;
      case 'tracks': this.clearRoutes(); this.alloc(m.n); break;
      case 'gains': case 'expectTracks': this.route(m); break;
      case 'blk': this.pcm.write(m.track, m.t0, m.data); break;
      // Quiet windows only extend, unless explicitly reset (end of an export), so overlapping callers cannot cut each other short.
      case 'quiet': this.quietUntil = m.reset ? m.until : Math.max(this.quietUntil, m.until); break;
      case 'click': this.queueClick(m.at, m.accent); break;
    }
  }

  private openWorker({ track, token, t0 }: Extract<InMsg, { t: 'pcmOpen' }>) {
    if (!Number.isSafeInteger(track) || track < 0 || track >= this.n || !validToken(token)) return;
    if (t0 !== undefined && !blockFrame(t0)) return;
    this.open(track, PCM.worker, token, t0);
    if (this.owns(this.workerOwners, track, token, t0 ?? 0)) this.port.postMessage({ t: 'pcmReady', track, token });
  }

  private closeWorker({ track, token, until }: Extract<InMsg, { t: 'pcmClose' }>) {
    if (!validToken(token) || (until !== undefined && !blockFrame(until))) return;
    this.retire(track, PCM.worker, token, until);
  }

  private attachMixerPort(port: MessagePort) {
    // This private host-worker port cannot send mixer controls or read the clock.
    port.onmessage = ({ data }) => {
      if (data?.t !== 'blk' || !(data.data instanceof Float32Array) || data.data.length !== LISTEN_FRAMES * 2) return;
      if (!Number.isSafeInteger(data.track) || !blockFrame(data.t0)) return;
      if (this.owns(this.workerOwners, data.track, data.token, data.t0)) {
        this.pcm.write(data.track, data.t0, data.data, PCM.worker, data.token);
      }
    };
  }

  private commandDsp(m: DspCommand) {
    if (!validToken(m.token) || m.track < 0 || m.track >= this.n) return;
    this.dsp ??= new SynchronousDsp(sampleRate, event => this.onDspReply(event), (track, token, t0, pcm) => {
      if (this.owns(this.syncOwners, track, token, t0)) this.pcm.write(track, t0, pcm, PCM.sync, token);
    }, (track, token, t0) => {
      if (this.owns(this.syncOwners, track, token, t0)) this.pcm.expectSync(track, t0);
    });
    if (m.t === 'dspClose') {
      if (m.until !== undefined && !blockFrame(m.until)) return;
      this.retire(m.track, PCM.sync, m.token, m.until);
    }
    this.dsp.command(m, currentFrame);
  }

  private startListening(m: Extract<InMsg, { t: 'listen' }>) {
    const validTrack = m.track === null || (m.track >= 0 && m.track < this.n);
    if (!validTrack || !(m.blocks > 0 && m.blocks <= LISTEN_BLOCKS)) {
      this.listening = null;
      return;
    }
    const frame = Math.ceil(Math.max(currentFrame, m.frame) / LISTEN_FRAMES) * LISTEN_FRAMES;
    this.listening = { ...m, frame, data: new Float32Array(LISTEN_FRAMES * 2), raw: false };
  }

  private clearRoutes() {
    this.cutovers.length = 0;
    this.dsp?.clear();
    this.workerOwners.clear();
    this.syncOwners.clear();
  }

  private flush() {
    this.clearRoutes();
    this.listening = null;
    this.pcm.flush();
    this.clicks.length = 0;
  }

  private queueClick(at: number, accent: boolean) {
    if (at + this.clickLen <= currentFrame || this.clicks.some(c => c.at === at) || this.clicks.length >= 64) return;
    this.clicks.push({ at, accent });
  }

  private onDspReply(event: DspEvent) {
    if (event.t === 'dspReady') {
      let from = 0;
      for (const range of this.syncOwners.get(event.track)?.values() ?? []) {
        if (Number.isFinite(range.until) && range.until > currentFrame) from = Math.max(from, range.until);
      }
      this.pcm.prepareSync(event.track);
      this.open(event.track, PCM.sync, event.token, from);
    }
    if (event.t === 'dspFault') this.retire(event.track, PCM.sync, event.token);
    this.port.postMessage(event);
  }

  private workerExpected(track: number, t0: number) {
    const routes = this.workerOwners.get(track);
    if (routes) for (const range of routes.values()) if (range.from <= t0 && t0 < range.until) return true;
    return false;
  }

  private owns(owners: PcmOwners, track: number, token: number, t0: number) {
    const range = owners.get(track)?.get(token);
    return range !== undefined && range.from <= t0 && t0 < range.until;
  }

  private open(track: number, source: typeof PCM.worker | typeof PCM.sync, token: number, from?: number) {
    const owners = source === PCM.worker ? this.workerOwners : this.syncOwners;
    let routes = owners.get(track);
    if (!routes) owners.set(track, routes = new Map());
    if (routes.has(token)) return;
    for (const [previous, range] of routes) {
      if (range.until <= currentFrame) routes.delete(previous);
      else if (range.until === Infinity || from === undefined) this.retire(track, source, previous);
      else if (range.until > from) this.retire(track, source, previous, from);
    }
    if (routes.size < RING_BLOCKS) routes.set(token, { from: from ?? 0, until: Infinity });
  }

  private retire(track: number, source: typeof PCM.worker | typeof PCM.sync, token: number, until = currentFrame) {
    const owners = source === PCM.worker ? this.workerOwners : this.syncOwners;
    const routes = owners.get(track);
    const range = routes?.get(token);
    if (!range) return;
    range.until = Math.min(range.until, until);
    if (range.until <= Math.max(range.from, currentFrame)) routes!.delete(token);
    this.pcm.retire(track, source, token, Math.max(currentFrame, range.until));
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
      const start = now - now % LISTEN_FRAMES;
      const ring = this.pcm.read(t, start, (start % RING) / LISTEN_FRAMES);
      const covered = Math.max(0, Math.min(Q, this.pcm.front[t]! - now));
      capture.raw = !this.direct[t];
      if (ring) {
        const gl = capture.raw ? 1 : (this.gains[t * 2] ?? 0);
        const gr = capture.raw ? 1 : (this.gains[t * 2 + 1] ?? 0);
        for (let i = 0; i < covered; i++) {
          const from = ((now + i) * 2) % ring.length;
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
    const left = out[0]!;
    const right = out[1]!;
    const now = currentFrame;
    this.applyCutovers(now);
    this.dsp?.process(now);
    this.mixTracks(now);
    this.outputQuantum(now, left, right);
    return this.running;
  }

  private applyCutovers(now: number) {
    while (this.cutovers.length && this.cutovers[0]!.at <= now) {
      const edit = this.cutovers.shift()!;
      if (edit.gains) this.setGains(edit.gains);
      if (edit.mask) this.expect(edit.mask);
    }
  }

  private mixTracks(now: number) {
    this.mixBuf.fill(0);
    const off = now % RING;
    const blockStart = now - now % LISTEN_FRAMES;
    const slot = Math.floor(off / LISTEN_FRAMES);
    for (let t = 0; t < this.n; t++) {
      const covered = this.coveredFrames(t, now, blockStart, slot);
      if (!covered) continue;
      const ring = this.pcm.read(t, blockStart, slot);
      if (!ring) continue;
      const peak = this.trackPeak(t, ring, ring.length === RING * 2 ? off : now - blockStart, covered);
      if (peak > this.peaks[t]!) this.peaks[t] = peak;
    }
  }

  private coveredFrames(track: number, now: number, blockStart: number, slot: number) {
    const front = this.pcm.front[track]!;
    const covered = front < 0 ? 0 : Math.max(0, Math.min(Q, front - now));
    if (!this.expecting[track] || now < this.quietUntil) return covered;
    const tags = this.pcm.tags[track];
    // An open lease is a promise for the first block too. A later write
    // can advance the frontier even if this slot has no tag yet.
    const missing = tags?.frames[slot] === blockStart ? tags.sources[slot] === PCM.missing
      : this.workerOwners.size > 0 && this.workerExpected(track, blockStart);
    if (missing || (front >= 0 && covered < Q)) this.starved[track]!++;
    return missing ? 0 : covered;
  }

  private trackPeak(track: number, ring: Float32Array, off: number, covered: number) {
    const gl = this.gains[track * 2] ?? 0;
    const gr = this.gains[track * 2 + 1] ?? 0;
    const end = Math.min(covered, (ring.length >> 1) - off);
    // A ring the shell has already summed into a group or the master is metered only.
    if (!this.direct[track]) {
      const peak = peakOf(ring, off, end, gl, gr);
      return end === covered ? peak : Math.max(peak, peakOf(ring, 0, covered - end, gl, gr));
    }
    const peak = mixInto(this.mixBuf, 0, ring, off, end, gl, gr);
    return end === covered ? peak : Math.max(peak, mixInto(this.mixBuf, end, ring, 0, covered - end, gl, gr));
  }

  private outputQuantum(now: number, left: Float32Array, right: Float32Array) {
    const mix = this.mixBuf;
    const g = this.master;
    if (this.clicks.length > 0) this.addClicks(now);
    else if (this.clickDirty) { this.clickBuf.fill(0); this.clickDirty = false; }
    let pl = this.masterPeak[0]!; let pr = this.masterPeak[1]!;
    for (let i = 0; i < Q; i++) {
      const l = mix[i * 2]! * g + this.clickBuf[i]!; const r = mix[i * 2 + 1]! * g + this.clickBuf[i]!;
      left[i] = l > 1 ? 1 : l < -1 ? -1 : l;
      right[i] = r > 1 ? 1 : r < -1 ? -1 : r;
      const al = l < 0 ? -l : l; const ar = r < 0 ? -r : r;
      if (al > pl) pl = al;
      if (ar > pr) pr = ar;
    }
    this.captureOutput(now, left, right);
    this.masterPeak[0] = pl;
    this.masterPeak[1] = pr;
    this.report(now, pl, pr);
  }

  private report(now: number, pl: number, pr: number) {
    this.quanta++;
    if (this.quanta % CLOCK_QUANTA === 0) this.port.postMessage({ t: 'clock', frame: now + Q });
    if (this.quanta % METER_QUANTA === 0) {
      this.port.postMessage({ t: 'meters', frame: now + Q, peaks: Array.from(this.peaks), master: [pl, pr], starved: Array.from(this.starved) });
      this.peaks.fill(0);
      this.masterPeak.fill(0);
    }
  }
}

registerProcessor('wubl-mixer', Mixer);
