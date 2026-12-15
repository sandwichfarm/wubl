// analyse_module: one scenario, measured closely. Play a note (or chord) on an instrument, or feed an effect a
// sine, noise, an impulse, a sweep or silence, at chosen params, and read what came out: level, DC, pitch and
// tuning, harmonics and THD, aliasing, envelope (attack and release), stereo, and for an effect its frequency
// response, latency and decay. The curves come back too, for pictures.

import type { DeviceEvent } from '@wubl/protocol';
import { fft } from '../analysis/dsp.ts';
import { noise, play, sine, SR, type Opener } from './driver.ts';
import {
  amplitudeSpectrum, dbOf, dcOf, decayFrames, foldedAliases, harmonics, latencyOf, mono, onBin, peakNear, peakOf, r1, r2, rmsOf, transfer, type Response,
} from './measure.ts';
import { describeResponse, noteName } from './suite.ts';

export type Signal = 'sine' | 'noise' | 'impulse' | 'sweep' | 'silence';
export interface AnalyseOptions {
  /** Instruments: notes to hold (default [60]), velocity, how long they are held. */
  readonly notes?: readonly number[];
  readonly velocity?: number;
  readonly hold_s?: number;
  /** Effects: what goes in (default sine), its frequency and level. */
  readonly input?: Signal;
  readonly freq?: number;
  readonly level_db?: number;
  readonly params?: Readonly<Record<string, number>>;
  /** Total length rendered, seconds (default: hold + 1, or 1.5 for effects). */
  readonly seconds?: number;
}

export interface Analysis {
  readonly module: string;
  readonly scenario: string;
  readonly level: { readonly peak_dbfs: number; readonly rms_dbfs: number; readonly crest_db: number };
  readonly dc: { readonly left: number; readonly right: number };
  readonly stereo: { readonly correlation: number; readonly width: number };
  readonly pitch?: { readonly hz: number; readonly expected_hz: number; readonly cents: number } | null;
  readonly harmonics?: { readonly f0: number; readonly levels_db: readonly (number | null)[]; readonly thd_pct: number; readonly inharmonic_db: number; readonly worst_stray?: { readonly hz: number; readonly db: number }; readonly centroid_hz: number };
  readonly aliasing_db?: number;
  readonly envelope?: { readonly attack_ms: number | null; readonly release_ms: number | null };
  readonly response?: Response & { readonly shape: string };
  readonly latency_frames?: number;
  readonly decay_ms?: number | null;
  /** For pictures: the waveform (min/max per column), the spectrum and the level over time. */
  readonly curves: {
    readonly wave: { readonly min: readonly number[]; readonly max: readonly number[]; readonly seconds: number };
    readonly spectrum: { readonly hz: readonly number[]; readonly db: readonly number[] };
    readonly envelope: readonly number[];
  };
}

const S = (s: number) => Math.round(s * SR);
const hzOf = (n: number) => 440 * 2 ** ((n - 69) / 12);

export async function analyseModule(open: Opener, o: AnalyseOptions = {}): Promise<Analysis> {
  const d = await open();
  try {
    const h = d.hello;
    const params = { ...o.params };
    let events: DeviceEvent[] = [], input: Float32Array | undefined, scenario: string, frames: number;
    let analyseFrom: number, analyseTo: number, offAt: number | null = null, f: number | null = null;
    const N = 16384;
    if (h.role === 'instrument') {
      const notes = o.notes?.length ? o.notes : [60];
      const hold = S(o.hold_s ?? 1);
      frames = S(o.seconds ?? (o.hold_s ?? 1) + 1);
      offAt = Math.min(hold, frames);
      events = notes.flatMap((n) => [{ t: 0, kind: 'on', note: n, vel: o.velocity ?? 0.8 } as DeviceEvent, ...(hold < frames ? [{ t: hold, kind: 'off', note: n } as DeviceEvent] : [])]);
      scenario = `${notes.map(noteName).join(' ')} held ${r2(hold / SR)} s at velocity ${o.velocity ?? 0.8}`;
      analyseTo = offAt; analyseFrom = Math.max(0, analyseTo - N);
      if (notes.length === 1) f = hzOf(notes[0]!);
    } else {
      const sig = o.input ?? 'sine', amp = 10 ** ((o.level_db ?? -6) / 20);
      frames = S(o.seconds ?? 1.5);
      const on = Math.min(frames, S(1));
      if (sig === 'sine') { f = onBin(o.freq ?? 1000, SR, N); input = sine(frames, f, amp, 0, on); }
      else if (sig === 'noise') input = noise(frames, amp, 0, on);
      else if (sig === 'impulse') { input = new Float32Array(frames * 2); input[S(0.01) * 2] = input[S(0.01) * 2 + 1] = amp; }
      else if (sig === 'sweep') {
        input = new Float32Array(frames * 2);
        const k = Math.log(20000 / 20), T = on / SR;
        for (let i = 0; i < on; i++) { const t = i / SR; input[i * 2] = input[i * 2 + 1] = amp * Math.sin(((2 * Math.PI * 20 * T) / k) * (Math.exp((t * k) / T) - 1)); }
      } else input = new Float32Array(frames * 2);
      scenario = `${sig}${sig === 'sine' ? ` ${Math.round(f!)} Hz` : ''} at ${o.level_db ?? -6} dBFS for ${r2(on / SR)} s`;
      offAt = sig === 'impulse' ? S(0.01) : on;
      analyseTo = on; analyseFrom = Math.max(0, on - N);
    }
    const r = await play(d, { frames, events, params, ...(input ? { input } : {}) });
    const pcm = r.pcm, x = mono(pcm);
    const pk = peakOf(pcm), rms = rmsOf(x);
    const [dl, dr] = dcOf(pcm, analyseFrom, analyseTo);
    // Stereo correlation and width (side/mid energy).
    let lr = 0, ll = 0, rr = 0, mid = 0, side = 0;
    for (let i = 0; i < frames; i++) { const L = pcm[i * 2]!, R = pcm[i * 2 + 1]!; lr += L * R; ll += L * L; rr += R * R; mid += (L + R) ** 2; side += (L - R) ** 2; }
    const spec = amplitudeSpectrum(x, analyseFrom, N);
    const out: { -readonly [K in keyof Analysis]?: Analysis[K] } = {
      module: h.name, scenario,
      level: { peak_dbfs: r1(dbOf(pk)), rms_dbfs: r1(dbOf(rms)), crest_db: r1(dbOf(pk) - dbOf(rms)) },
      dc: { left: Math.round(dl * 1e6) / 1e6, right: Math.round(dr * 1e6) / 1e6 },
      stereo: { correlation: ll > 0 && rr > 0 ? r2(lr / Math.sqrt(ll * rr)) : 0, width: mid > 0 ? r2(Math.sqrt(side / mid)) : 0 },
    };
    if (f !== null) {
      const p = peakNear(spec, SR, N, f * 2 ** (-1 / 12), f * 2 ** (1 / 12));
      out.pitch = p && p.amp > 1e-5 ? { hz: r2(p.hz), expected_hz: r2(f), cents: r1(1200 * Math.log2(p.hz / f)) } : null;
      if (p && p.amp > 1e-5) {
        const hm = harmonics(spec, SR, N, p.hz);
        out.harmonics = { f0: r2(hm.f0), levels_db: hm.levels, thd_pct: hm.thdPct, inharmonic_db: hm.inharmonicDb, ...(hm.worst ? { worst_stray: hm.worst } : {}), centroid_hz: hm.centroid };
        if (h.role === 'effect') out.aliasing_db = foldedAliases(spec, SR, N, f).db;
      }
    }
    // Envelope: 5 ms RMS; attack = time to within 3 dB of the loudest point; release = time from note-off to −60 dB.
    const win = S(0.005), env: number[] = [];
    for (let i = 0; i + win <= frames; i += win) env.push(r1(Math.max(-120, dbOf(rmsOf(x, i, i + win)))));
    if (h.role === 'instrument') {
      const top = Math.max(...env.slice(0, Math.ceil((offAt ?? frames) / win)));
      const a = env.findIndex((v) => v >= top - 3);
      out.envelope = { attack_ms: a >= 0 ? a * 5 : null, release_ms: offAt !== null && offAt < frames ? (() => { const df = decayFrames(x, offAt, SR); return df === null ? null : Math.round((df / SR) * 1000); })() : null };
    }
    if (input && (o.input === 'noise' || o.input === 'sweep' || o.input === 'impulse')) {
      const xi = mono(input);
      const lag = latencyOf(xi, x, S(0.1));
      out.latency_frames = o.input === 'impulse' ? Math.max(0, x.reduce((best, v, i) => (Math.abs(v) > Math.abs(x[best]!) ? i : best), 0) - S(0.01)) : lag;
      if (o.input !== 'impulse') {
        const len = Math.min(offAt!, frames - lag);
        const resp = transfer(xi.subarray(0, len), x.subarray(lag, lag + len), SR, 48);
        out.response = { ...resp, shape: describeResponse(resp) };
      } else {
        // Impulse: the (unwindowed) spectrum of the response over the impulse's height is the frequency response.
        const n = 16384, re = new Float64Array(n), im = new Float64Array(n), amp = 10 ** ((o.level_db ?? -6) / 20);
        re.set(x.subarray(S(0.01), Math.min(x.length, S(0.01) + n)));
        fft(re, im);
        const hz: number[] = [], db: number[] = [];
        for (let i = 0; i < 48; i++) {
          const fr = 20 * 1000 ** (i / 47), k = Math.round((fr * n) / SR);
          hz.push(Math.round(fr)); db.push(r1(Math.max(-120, dbOf(Math.hypot(re[k]!, im[k]!) / amp))));
        }
        out.response = { hz, db, coherence: [], shape: describeResponse({ hz, db, coherence: [] }) };
      }
    }
    if (offAt !== null && offAt < frames && h.role === 'effect') {
      const df = decayFrames(x, offAt, SR);
      out.decay_ms = df === null ? null : Math.round((df / SR) * 1000);
    }
    // Curves for pictures.
    const cols = 480, per = Math.max(1, Math.floor(frames / cols)), mn: number[] = [], mx: number[] = [];
    for (let c = 0; c < cols; c++) {
      let a = Infinity, b = -Infinity;
      for (let i = c * per; i < Math.min(frames, (c + 1) * per); i++) { a = Math.min(a, x[i]!); b = Math.max(b, x[i]!); }
      mn.push(Number.isFinite(a) ? r2(a) : 0); mx.push(Number.isFinite(b) ? r2(b) : 0);
    }
    const sh: number[] = [], sd: number[] = [];
    for (let i = 0; i < 160; i++) {
      const lo = 20 * 1000 ** (i / 160), hi = 20 * 1000 ** ((i + 1) / 160);
      const k0 = Math.max(1, Math.floor((lo * N) / SR)), k1 = Math.max(k0, Math.min(spec.length - 1, Math.ceil((hi * N) / SR)));
      let m = 0; for (let k = k0; k <= k1; k++) m = Math.max(m, spec[k]!);
      sh.push(Math.round(Math.sqrt(lo * hi))); sd.push(r1(Math.max(-140, dbOf(m))));
    }
    out.curves = { wave: { min: mn, max: mx, seconds: r2(frames / SR) }, spectrum: { hz: sh, db: sd }, envelope: env };
    return out as Analysis;
  } finally {
    d.close();
  }
}
