import { Svf, VoiceAllocator, clamp, softclip, type DeviceDefinition, type ParamSpec, type Zone } from '@wubl/device';

/**
 * sampler: plays audio clips (protocol 0.4).
 *
 * The shell loads each sample once (`sample.load`, interleaved stereo at the
 * studio rate) and sends a `zone` before every note-on from an audio clip:
 * which sample, which frames, how far to transpose it. A note-on without a
 * zone (the keyboard) replays the zone that note last had, or else the last
 * zone played, transposed from note 60; with no sample at all it plays a
 * short built-in blip, so the module is never silent when you test it. A
 * note-on whose zone names a sample it has not got (not on this machine) is
 * silent: the clip's audio is missing, not a test.
 *
 * GATE releases on note-off; ONE-SHOT plays to the end of the zone. CHOKE ON
 * cuts every other voice on a new note, like a break played one slice at a
 * time. Reading is linear-interpolated and deterministic.
 *
 * GRAIN (issue #47) plays the zone as a cloud of short windowed grains while
 * the key is held: a read head starts at SCAN and moves through the zone at
 * SPEED (100% = the original speed, 0 = frozen, negative = backwards; it
 * wraps), so time and pitch are independent. Each grain is GRAIN ms long,
 * DENSITY of them start per second, SPRAY scatters where they start, JITTER
 * detunes each one at random and SPREAD pans them. The randomness is seeded:
 * a render repeats exactly.
 */

export const MODES = ['GATE', 'ONE-SHOT', 'GRAIN'] as const;
export const CHOKE = ['OFF', 'ON'] as const;
const VOICES = 16;
const ROOT = 60;

export const params: readonly ParamSpec[] = [
  { id: 'gain', name: 'GAIN', min: -24, max: 12, default: 0, unit: 'dB', step: 0.1 },
  { id: 'pitch', name: 'PITCH', min: -24, max: 24, default: 0, unit: 'st', step: 1 },
  { id: 'attack', name: 'ATTACK', min: 0.1, max: 2000, default: 0.1, curve: 'exp', unit: 'ms' },
  { id: 'release', name: 'RELEASE', min: 2, max: 5000, default: 30, curve: 'exp', unit: 'ms' },
  { id: 'mode', name: 'MODE', min: 0, max: 2, default: 0, step: 1, options: MODES },
  { id: 'choke', name: 'CHOKE', min: 0, max: 1, default: 1, step: 1, options: CHOKE },
  { id: 'filter', name: 'FILTER', min: 40, max: 20000, default: 20000, curve: 'exp', unit: 'Hz' },
  { id: 'drive', name: 'DRIVE', min: 0, max: 100, default: 0, unit: '%' },
  { id: 'grain', name: 'GRAIN', min: 5, max: 500, default: 80, curve: 'exp', unit: 'ms' },
  { id: 'density', name: 'DENSITY', min: 1, max: 200, default: 30, curve: 'exp', unit: '/s' },
  { id: 'scan', name: 'SCAN', min: 0, max: 100, default: 0, unit: '%' },
  { id: 'speed', name: 'SPEED', min: -200, max: 200, default: 100, unit: '%' },
  { id: 'spray', name: 'SPRAY', min: 0, max: 1000, default: 20, curve: 'exp', unit: 'ms' },
  { id: 'jitter', name: 'JITTER', min: 0, max: 1200, default: 0, unit: 'ct' },
  { id: 'spread', name: 'SPREAD', min: 0, max: 100, default: 30, unit: '%' },
];

/** Grains one voice can have sounding at once. */
const GRAINS = 24;

/** xorshift32 in [0, 1). */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

class Grain {
  on = false; pos = 0; step = 1; age = 0; len = 1; gl = 1; gr = 1;
}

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
  /** GRAIN: read head (frames into the zone, wrapping), frames until the next grain, the grains. */
  grain = false; head = 0; next = 0;
  readonly grains: Grain[] = Array.from({ length: GRAINS }, () => new Grain());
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
    { name: 'GRAIN', params: ['grain', 'density', 'scan', 'speed'] },
    { name: 'CLOUD', params: ['spray', 'jitter', 'spread'] },
  ],
  create({ sampleRate: sr }) {
    const pool = new VoiceAllocator(Array.from({ length: VOICES }, () => new Voice()));
    const voices = pool.voices;
    const fl = new Svf(sr);
    const fr = new Svf(sr);
    const builtIn = blip(sr);
    const p = { gain: 1, pitch: 0, attack: 0.0001, release: 0.03, mode: 0, choke: 1, filter: 20000, drive: 0, grain: 0.08, density: 30, scan: 0, speed: 1, spray: 0.02, jitter: 0, spread: 0.3 };
    const rand = rng(0x5eed);
    const pending = new Map<number, Bound>();
    const byNote = new Map<number, Bound>();
    /** Notes whose zone named a sample this device has not got: their next note-on is silent. */
    const missing = new Set<number>();
    let last: Bound | null = null;
    const setFilter = () => { fl.set(p.filter, 0.1); fr.set(p.filter, 0.1); };
    setFilter();

    const gOut = { l: 0, r: 0 };
    /** One output frame of a GRAIN voice: start grains on schedule, sum the sounding ones, move the head. */
    const grainFrame = (v: Voice): { l: number; r: number } => {
      const span = Math.max(2, v.hi - v.lo);
      if (--v.next <= 0) {
        v.next += Math.max(1, sr / p.density);
        const g = v.grains.find((x) => !x.on);
        if (g) {
          const len = Math.max(16, Math.round(p.grain * sr));
          let at = v.head + (rand() * 2 - 1) * p.spray * sr;
          at = ((at % span) + span) % span;
          g.on = true; g.age = 0; g.len = len;
          g.step = v.step * Math.pow(2, ((rand() * 2 - 1) * p.jitter) / 1200);
          g.pos = v.reverse ? v.hi - 1 - at : v.lo + at;
          const pan = (rand() * 2 - 1) * p.spread;
          g.gl = Math.sqrt(0.5 * (1 - pan)); g.gr = Math.sqrt(0.5 * (1 + pan));
        }
      }
      const norm = 1 / Math.sqrt(Math.max(1, p.density * p.grain));
      let l = 0, r = 0;
      for (const g of v.grains) {
        if (!g.on) continue;
        if (g.age >= g.len) { g.on = false; continue; }
        // Wrap reads inside the zone so a grain never runs off its end.
        let x = g.pos - v.lo;
        x = ((x % span) + span) % span + v.lo;
        const k = Math.floor(x), f = x - k, k2 = k + 1 >= v.hi ? v.lo : k + 1;
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * g.age) / g.len);
        const sl = v.pcm[k * 2]! + (v.pcm[k2 * 2]! - v.pcm[k * 2]!) * f;
        const sr2 = v.pcm[k * 2 + 1]! + (v.pcm[k2 * 2 + 1]! - v.pcm[k * 2 + 1]!) * f;
        l += sl * w * g.gl * 1.41421356 * norm; r += sr2 * w * g.gr * 1.41421356 * norm;
        g.pos += v.reverse ? -g.step : g.step;
        g.age++;
      }
      v.head += p.speed;
      if (v.head >= span || v.head < 0) v.head = ((v.head % span) + span) % span;
      gOut.l = l; gOut.r = r;
      return gOut;
    };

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
          case 'grain': p.grain = v / 1000; break;
          case 'density': p.density = v; break;
          case 'scan': p.scan = v / 100; break;
          case 'speed': p.speed = v / 100; break;
          case 'spray': p.spray = v / 1000; break;
          case 'jitter': p.jitter = v; break;
          case 'spread': p.spread = v / 100; break;
        }
      },
      zone(note, zone, pcm) {
        if (pcm) { pending.set(note, { zone, pcm }); missing.delete(note); }
        else { pending.delete(note); missing.add(note); }
      },
      noteOn(note, vel) {
        if (missing.delete(note)) return;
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
        v.grain = p.mode === 2;
        if (v.grain) {
          v.head = clamp(p.scan, 0, 1) * Math.max(0, frames - 1);
          v.next = 0;
          for (const g of v.grains) g.on = false;
        }
      },
      noteOff(note) {
        if (p.mode === 1) return;
        for (const v of pool.find(note)) release(v);
      },
      panic() {
        for (const v of voices) { v.on = false; v.note = -1; }
        pending.clear();
        missing.clear();
        fl.reset(); fr.reset();
      },
      render(out, offset, frames) {
        const filt = p.filter < 19999;
        const drive = p.drive;
        for (let i = 0; i < frames; i++) {
          let l = 0; let r = 0;
          for (const v of voices) {
            if (!v.on) continue;
            if (v.grain) {
              if (v.releasing) { v.env *= v.rel; if (v.env < 1e-4) { v.on = false; continue; } }
              else if (v.env < 1) v.env = Math.min(1, v.env + v.att);
              const g = grainFrame(v);
              l += g.l * v.env * v.gain; r += g.r * v.env * v.gain;
              continue;
            }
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
