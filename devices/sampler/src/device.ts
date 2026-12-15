import { Svf, VoiceAllocator, clamp, softclip, type DeviceDefinition, type ParamSpec, type Zone } from '@wubl/device';

/**
 * sampler: plays audio clips (protocol 0.4).
 *
 * The shell loads each sample once (`sample.load`, interleaved stereo at the
 * studio rate) and sends a `zone` before every note-on from an audio clip:
 * which sample, which frames, how far to transpose it. A note-on without a
 * zone (the keyboard) replays the zone that note last had, or else the last
 * zone played, transposed from note 60; with no sample at all it plays a
 * short built-in blip, so the module is never silent when you test it.
 *
 * GATE releases on note-off; ONE-SHOT plays to the end of the zone. CHOKE ON
 * cuts every other voice on a new note, like a break played one slice at a
 * time. Reading is linear-interpolated and deterministic.
 */

export const MODES = ['GATE', 'ONE-SHOT'] as const;
export const CHOKE = ['OFF', 'ON'] as const;
const VOICES = 16;
const ROOT = 60;

export const params: readonly ParamSpec[] = [
  { id: 'gain', name: 'GAIN', min: -24, max: 12, default: 0, unit: 'dB', step: 0.1 },
  { id: 'pitch', name: 'PITCH', min: -24, max: 24, default: 0, unit: 'st', step: 1 },
  { id: 'attack', name: 'ATTACK', min: 0.1, max: 2000, default: 0.1, curve: 'exp', unit: 'ms' },
  { id: 'release', name: 'RELEASE', min: 2, max: 5000, default: 30, curve: 'exp', unit: 'ms' },
  { id: 'mode', name: 'MODE', min: 0, max: 1, default: 0, step: 1, options: MODES },
  { id: 'choke', name: 'CHOKE', min: 0, max: 1, default: 1, step: 1, options: CHOKE },
  { id: 'filter', name: 'FILTER', min: 40, max: 20000, default: 20000, curve: 'exp', unit: 'Hz' },
  { id: 'drive', name: 'DRIVE', min: 0, max: 100, default: 0, unit: '%' },
];

/** The built-in blip: a 0.3 s decaying sine at A4 (440 Hz at note 69), generated per sample rate. */
function blip(sr: number): Float32Array {
  const n = Math.round(sr * 0.3);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const v = Math.sin(0.3 + (2 * Math.PI * 261.6256 * i) / sr) * Math.exp((-i / sr) * 14) * 0.6;
    out[i * 2] = v; out[i * 2 + 1] = v;
  }
  return out;
}

interface Bound { readonly zone: Zone; readonly pcm: Float32Array }

class Voice {
  note = -1; age = 0;
  on = false;
  pcm: Float32Array = new Float32Array(2);
  pos = 0; step = 1; lo = 0; hi = 0; reverse = false; gain = 1;
  env = 0; att = 1; rel = 0.999; releasing = false;
  active(): boolean { return this.on; }
}

export const definition: DeviceDefinition = {
  name: 'sampler',
  role: 'instrument',
  color: '#F4F4F4',
  samples: true,
  params,
  pages: [
    { name: 'PLAY', params: ['gain', 'pitch', 'attack', 'release'] },
    { name: 'SHAPE', params: ['mode', 'choke', 'filter', 'drive'] },
  ],
  create({ sampleRate: sr }) {
    const pool = new VoiceAllocator(Array.from({ length: VOICES }, () => new Voice()));
    const voices = pool.voices;
    const fl = new Svf(sr);
    const fr = new Svf(sr);
    const builtIn = blip(sr);
    const p = { gain: 1, pitch: 0, attack: 0.0001, release: 0.03, mode: 0, choke: 1, filter: 20000, drive: 0 };
    const pending = new Map<number, Bound>();
    const byNote = new Map<number, Bound>();
    let last: Bound | null = null;
    const setFilter = () => { fl.set(p.filter, 0.1); fr.set(p.filter, 0.1); };
    setFilter();

    const release = (v: Voice) => { v.releasing = true; v.rel = Math.exp(-6.9 / Math.max(1, p.release * sr)); };

    return {
      param(id, v) {
        switch (id) {
          case 'gain': p.gain = Math.pow(10, v / 20); break;
          case 'pitch': p.pitch = v; break;
          case 'attack': p.attack = v / 1000; break;
          case 'release': p.release = v / 1000; break;
          case 'mode': p.mode = Math.round(v); break;
          case 'choke': p.choke = Math.round(v); break;
          case 'filter': p.filter = v; setFilter(); break;
          case 'drive': p.drive = v / 100; break;
        }
      },
      zone(note, zone, pcm) {
        if (pcm) pending.set(note, { zone, pcm });
        else pending.delete(note);
      },
      noteOn(note, vel) {
        let b = pending.get(note);
        pending.delete(note);
        let semis = 0;
        if (b) byNote.set(note, b);
        else {
          b = byNote.get(note);
          if (!b && last) { b = last; semis = note - ROOT; }
        }
        let pcm: Float32Array;
        let start = 0; let frames: number; let gain = 1; let reverse = false;
        if (b) {
          last = b;
          pcm = b.pcm;
          const total = pcm.length >> 1;
          start = clamp(Math.round(b.zone.start), 0, Math.max(0, total - 1));
          frames = clamp(Math.round(b.zone.frames), 1, total - start);
          semis += b.zone.semis;
          gain = b.zone.gain;
          reverse = b.zone.reverse === true;
        } else {
          pcm = builtIn;
          frames = pcm.length >> 1;
          semis = note - ROOT;
        }
        if (p.choke === 1) for (const o of voices) if (o.on && o.note !== note) release(o);
        const v = pool.take(note);
        v.on = true;
        v.pcm = pcm;
        v.lo = start; v.hi = start + frames;
        v.reverse = reverse;
        v.pos = reverse ? v.hi - 1 : v.lo;
        v.step = Math.pow(2, (semis + p.pitch) / 12);
        v.gain = gain * (0.25 + 0.75 * clamp(vel, 0, 1));
        v.att = 1 / Math.max(1, p.attack * sr);
        v.env = v.att; // the first sample already sounds
        v.releasing = false;
      },
      noteOff(note) {
        if (p.mode === 1) return;
        for (const v of pool.find(note)) release(v);
      },
      panic() {
        for (const v of voices) { v.on = false; v.note = -1; }
        pending.clear();
        fl.reset(); fr.reset();
      },
      render(out, offset, frames) {
        const filt = p.filter < 19999;
        const drive = p.drive;
        for (let i = 0; i < frames; i++) {
          let l = 0; let r = 0;
          for (const v of voices) {
            if (!v.on) continue;
            const x = v.pos;
            if (v.reverse ? x < v.lo : x >= v.hi - 1) { v.on = false; continue; }
            const k = Math.floor(x);
            const f = x - k;
            const a = k * 2; const c = Math.min(k + 1, v.hi - 1) * 2;
            const sl = v.pcm[a]! + (v.pcm[c]! - v.pcm[a]!) * f;
            const sr2 = v.pcm[a + 1]! + (v.pcm[c + 1]! - v.pcm[a + 1]!) * f;
            if (v.releasing) { v.env *= v.rel; if (v.env < 1e-4) { v.on = false; continue; } }
            else if (v.env < 1) v.env = Math.min(1, v.env + v.att);
            // A short fade over the last 64 frames of the zone, so a cut never clicks.
            const left = v.reverse ? x - v.lo : v.hi - 1 - x;
            const tail = left < 64 ? left / 64 : 1;
            const g = v.env * v.gain * tail;
            l += sl * g; r += sr2 * g;
            v.pos += v.reverse ? -v.step : v.step;
          }
          if (filt) { fl.process(l); fr.process(r); l = fl.lp; r = fr.lp; }
          l *= p.gain; r *= p.gain;
          if (drive > 0) { const d = 1 + drive * 6; l = softclip(l * d) / Math.sqrt(d); r = softclip(r * d) / Math.sqrt(d); }
          out[(offset + i) * 2] = l;
          out[(offset + i) * 2 + 1] = r;
        }
      },
    };
  },
};
