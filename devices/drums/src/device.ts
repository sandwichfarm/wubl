import { Noise, Svf, softclip, clamp, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/**
 * drums: eight synthesized one-shot voices on notes 36..43.
 * Every voice starts at full phase (cosine) or with noise, so its first
 * sample is non-zero and the onset lands exactly where the shell put it.
 */

export const VOICES = ['KICK', 'SNARE', 'CH', 'OH', 'CLAP', 'RIM', 'TOM', 'PERC'] as const;
const BASE = 36;
const TAU = 2 * Math.PI;

/** Per-sample multiplier reaching -60 dB in `ms`. */
const decay60 = (ms: number, sr: number): number => Math.exp(-6.9 / Math.max(1, (ms / 1000) * sr));
/** Per-sample multiplier with time constant `ms`. */
const tau = (ms: number, sr: number): number => Math.exp(-1 / Math.max(1, (ms / 1000) * sr));
const QUIET = 1e-4;

abstract class Voice {
  active = false;
  vel = 0;
  amp = 0;
  /** The four page params, in page order (Q W E R). */
  p = [0, 0, 0, 0];
  constructor(protected readonly sr: number, protected readonly noise: Noise) {}
  trigger(vel: number): void { this.vel = vel; this.active = true; this.amp = 1; this.start(); }
  kill(): void { this.active = false; this.amp = 0; this.reset(); }
  protected abstract start(): void;
  protected reset(): void {}
  /** One sample; caller has checked `active`. */
  abstract next(): number;
  protected done(): void { this.active = false; this.amp = 0; }
  get level(): number { return this.p[3]! / 100; }
}

/** Sine body with a pitch drop, a noise click and drive. */
class Kick extends Voice {
  private ph = 0; private pitch = 0; private click = 0; private last = 0;
  private dk = 0; private pk = 0; private ck = 0;
  protected start(): void {
    this.ph = 0; this.pitch = 1; this.click = 1;
    this.dk = decay60(this.p[1]!, this.sr); this.pk = tau(28, this.sr); this.ck = tau(1.2, this.sr);
  }
  next(): number {
    const tune = this.p[0]!; const drive = this.p[2]!;
    const f = tune * (1 + this.pitch * (3 + 3 * this.vel));
    const body = Math.cos(TAU * this.ph);
    this.ph += f / this.sr; if (this.ph >= 1) this.ph -= 1;
    const n = this.noise.next(); const hp = (n - this.last) * 0.5; this.last = n;
    const x = (body * this.amp + hp * this.click * (0.2 + 0.4 * this.vel)) * (0.6 + 0.4 * this.vel);
    this.amp *= this.dk; this.pitch *= this.pk; this.click *= this.ck;
    if (this.amp < QUIET) this.done();
    const g = 1 + (drive / 100) * 6;
    return (softclip(x * g) / (1 + (drive / 100) * 0.6)) * this.vel;
  }
}

/** Two detuned sines plus band-limited noise; TONE blends body → snap. */
class Snare extends Voice {
  private p1 = 0; private p2 = 0; private body = 0; private pitch = 0; private lp = 0;
  private dk = 0; private bk = 0; private pk = 0; private lpA = 0;
  private readonly hp: Svf;
  constructor(sr: number, noise: Noise) { super(sr, noise); this.hp = new Svf(sr); this.hp.set(1400, 0.15); }
  protected start(): void {
    this.p1 = 0; this.p2 = 0; this.body = 1; this.pitch = 1;
    const d = this.p[1]!;
    this.dk = decay60(d, this.sr); this.bk = decay60(d * 0.55, this.sr); this.pk = tau(12, this.sr);
    this.lpA = 1 - Math.exp((-TAU * (4500 + 6000 * this.vel)) / this.sr);
  }
  protected reset(): void { this.hp.reset(); this.lp = 0; }
  next(): number {
    const tune = this.p[0]!; const tone = this.p[2]! / 100;
    const f = tune * (1 + 0.6 * this.pitch);
    const b = (Math.cos(TAU * this.p1) * 0.7 + Math.cos(TAU * this.p2) * 0.35) * this.body;
    this.p1 += f / this.sr; if (this.p1 >= 1) this.p1 -= 1;
    this.p2 += (f * 1.62) / this.sr; if (this.p2 >= 1) this.p2 -= 1;
    this.hp.process(this.noise.next());
    this.lp += (this.hp.hp - this.lp) * this.lpA;
    const x = b * (1 - tone) + this.lp * 1.4 * tone * this.amp;
    this.amp *= this.dk; this.body *= this.bk; this.pitch *= this.pk;
    if (this.amp < QUIET) this.done();
    return softclip(x * 1.3) * this.vel;
  }
}

/** 808-style metal: six square partials plus noise, high-passed. */
const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];
class Hat extends Voice {
  private readonly ph = new Float64Array(6);
  private readonly f: Svf; private readonly bp: Svf;
  private dk = 0; private chokeK = 0; private choking = false; private lp = 0; private lpA = 0; private k = 0;
  constructor(sr: number, noise: Noise) {
    super(sr, noise);
    this.f = new Svf(sr); this.bp = new Svf(sr);
    for (let i = 0; i < 6; i++) this.ph[i] = (i * 0.137) % 1;
  }
  protected start(): void {
    this.dk = decay60(this.p[1]!, this.sr); this.chokeK = tau(4, this.sr); this.choking = false;
    this.k = (Math.pow(2, this.p[0]! / 12) * 1.6) / this.sr;
    this.f.set(this.p[2]!, 0.25);
    this.bp.set(this.p[2]! * 1.25, 0.35);
    this.lpA = 1 - Math.exp((-TAU * (9000 + 9000 * this.vel)) / this.sr);
  }
  protected reset(): void { this.f.reset(); this.bp.reset(); this.lp = 0; }
  choke(): void { if (this.active) this.choking = true; }
  next(): number {
    const k = this.k;
    let m = 0;
    for (let i = 0; i < 6; i++) {
      let p = this.ph[i]! + METAL[i]! * k; if (p >= 1) p -= 1;
      this.ph[i] = p; m += p < 0.5 ? 1 : -1;
    }
    this.f.process(m * 0.12 + this.noise.next() * 0.35);
    this.bp.process(this.f.hp);
    this.lp += (this.f.hp + this.bp.bp * 0.8 - this.lp) * this.lpA;
    const x = this.lp * this.amp * this.vel * 1.6;
    this.amp *= this.choking ? this.chokeK : this.dk;
    if (this.amp < QUIET) this.done();
    return x;
  }
}

/** Four quick noise bursts, then a tail, through a band-pass. */
class Clap extends Voice {
  private t = 0; private burst = 0; private tail = 0; private gap = 0;
  private bk = 0; private dk = 0;
  private readonly f: Svf;
  constructor(sr: number, noise: Noise) { super(sr, noise); this.f = new Svf(sr); }
  protected start(): void {
    this.t = 0; this.burst = 1; this.tail = 1;
    this.gap = Math.round(((5 + (this.p[2]! / 100) * 12) / 1000) * this.sr);
    this.bk = tau(2.4, this.sr); this.dk = decay60(this.p[1]!, this.sr);
    this.f.set(this.p[0]! * (0.85 + 0.3 * this.vel), 0.45);
  }
  protected reset(): void { this.f.reset(); }
  next(): number {
    if (this.t > 0 && this.t <= 3 * this.gap && this.t % this.gap === 0) this.burst = 1;
    this.t++;
    this.f.process(this.noise.next());
    const env = this.burst + this.tail * 0.45;
    const x = (this.f.bp * 1.4 + this.f.hp * 0.25) * env;
    this.burst *= this.bk; this.tail *= this.dk;
    if (this.t > 3 * this.gap && this.tail < QUIET && this.burst < QUIET) this.done();
    return softclip(x * 1.2) * this.vel;
  }
}

/** Two short resonant partials plus a noise tick. */
class Rim extends Voice {
  private p1 = 0; private p2 = 0; private tick = 0; private last = 0;
  private dk = 0; private tk = 0;
  protected start(): void {
    this.p1 = 0; this.p2 = 0; this.tick = 1;
    this.dk = decay60(this.p[1]!, this.sr); this.tk = tau(0.8, this.sr);
  }
  next(): number {
    const f = this.p[0]!; const tone = this.p[2]! / 100;
    const body = Math.cos(TAU * this.p1) * 0.8 + Math.cos(TAU * this.p2) * 0.5;
    this.p1 += f / this.sr; if (this.p1 >= 1) this.p1 -= 1;
    this.p2 += (f * 0.273) / this.sr; if (this.p2 >= 1) this.p2 -= 1;
    const n = this.noise.next(); const hp = n - this.last; this.last = n;
    const x = body * this.amp + hp * this.tick * tone;
    this.amp *= this.dk; this.tick *= this.tk;
    if (this.amp < QUIET) this.done();
    return softclip(x * 1.2) * this.vel;
  }
}

/** Sine with a downward pitch sweep and a soft noise attack. */
class Tom extends Voice {
  private ph = 0; private pitch = 0; private n = 0;
  private dk = 0; private pk = 0; private nk = 0;
  protected start(): void {
    this.ph = 0; this.pitch = 1; this.n = 1;
    this.dk = decay60(this.p[1]!, this.sr); this.pk = tau(70, this.sr); this.nk = tau(4, this.sr);
  }
  next(): number {
    const f = this.p[0]! * (1 + (this.p[2]! / 100) * 1.6 * this.pitch);
    const body = Math.cos(TAU * this.ph);
    this.ph += f / this.sr; if (this.ph >= 1) this.ph -= 1;
    const x = body * this.amp + this.noise.next() * this.n * 0.15;
    this.amp *= this.dk; this.pitch *= this.pk; this.n *= this.nk;
    if (this.amp < QUIET) this.done();
    return softclip(x * 1.4) * this.vel;
  }
}

/** Two-operator FM blip; the index falls faster than the level. */
class Perc extends Voice {
  private pc = 0; private pm = 0; private idx = 0;
  private dk = 0; private ik = 0;
  protected start(): void {
    this.pc = 0; this.pm = 0; this.idx = 1;
    this.dk = decay60(this.p[1]!, this.sr); this.ik = decay60(this.p[1]! * 0.35, this.sr);
  }
  next(): number {
    const f = this.p[0]!; const depth = (this.p[2]! / 100) * 6 * (0.5 + 0.5 * this.vel);
    this.pc += f / this.sr; if (this.pc >= 1) this.pc -= 1;
    this.pm += (f * 1.41) / this.sr; if (this.pm >= 1) this.pm -= 1;
    const x = Math.cos(TAU * this.pc + depth * this.idx * Math.sin(TAU * this.pm)) * this.amp * this.vel;
    this.amp *= this.dk; this.idx *= this.ik;
    if (this.amp < QUIET) this.done();
    return x * 0.8;
  }
}

const pct = (id: string, name: string, def: number): ParamSpec => ({ id, name, min: 0, max: 100, default: def, unit: '%' });
const hz = (id: string, name: string, min: number, max: number, def: number): ParamSpec => ({ id, name, min, max, default: def, curve: 'exp', unit: 'Hz' });
const ms = (id: string, name: string, min: number, max: number, def: number): ParamSpec => ({ id, name, min, max, default: def, curve: 'exp', unit: 'ms' });

/** Per voice, its four page params in Q W E R order. */
const VOICE_PARAMS: readonly (readonly ParamSpec[])[] = [
  [hz('kick_tune', 'TUNE', 30, 120, 49), ms('kick_decay', 'DECAY', 80, 2000, 460), pct('kick_drive', 'DRIVE', 40), pct('kick_level', 'LEVEL', 90)],
  [hz('snare_tune', 'TUNE', 120, 400, 185), ms('snare_decay', 'DECAY', 60, 800, 230), pct('snare_tone', 'TONE', 62), pct('snare_level', 'LEVEL', 80)],
  [{ id: 'ch_tune', name: 'TUNE', min: -12, max: 12, default: 0, step: 0.1, unit: 'st' }, ms('ch_decay', 'DECAY', 10, 400, 55), hz('ch_tone', 'TONE', 2500, 14000, 7600), pct('ch_level', 'LEVEL', 62)],
  [{ id: 'oh_tune', name: 'TUNE', min: -12, max: 12, default: 0, step: 0.1, unit: 'st' }, ms('oh_decay', 'DECAY', 80, 2500, 420), hz('oh_tone', 'TONE', 2500, 14000, 7000), pct('oh_level', 'LEVEL', 55)],
  [hz('clap_tune', 'TUNE', 500, 3000, 1150), ms('clap_decay', 'DECAY', 50, 1200, 300), pct('clap_spread', 'SPREAD', 45), pct('clap_level', 'LEVEL', 75)],
  [hz('rim_tune', 'TUNE', 700, 3200, 1700), ms('rim_decay', 'DECAY', 10, 250, 38), pct('rim_tone', 'TONE', 45), pct('rim_level', 'LEVEL', 65)],
  [hz('tom_tune', 'TUNE', 50, 400, 118), ms('tom_decay', 'DECAY', 80, 1500, 380), pct('tom_sweep', 'SWEEP', 45), pct('tom_level', 'LEVEL', 75)],
  [hz('perc_tune', 'TUNE', 100, 2400, 520), ms('perc_decay', 'DECAY', 20, 800, 140), pct('perc_fm', 'FM', 50), pct('perc_level', 'LEVEL', 65)],
];

const MASTER_PARAMS: readonly ParamSpec[] = [
  pct('drive', 'DRIVE', 18),
  { id: 'tone', name: 'TONE', min: -100, max: 100, default: 0, unit: '%' },
  pct('width', 'WIDTH', 70),
  pct('level', 'LEVEL', 80),
];

/** Stereo placement per voice at WIDTH 100%. */
const PANS = [0, 0, 0.35, 0.25, -0.15, -0.4, -0.3, 0.45];

export const params: readonly ParamSpec[] = [...VOICE_PARAMS.flat(), ...MASTER_PARAMS];

/** id → [voice index, slot] for voice params. */
const SLOT = new Map<string, readonly [number, number]>(VOICE_PARAMS.flatMap((ps, v) => ps.map((p, s) => [p.id, [v, s] as const] as const)));

export const definition: DeviceDefinition = {
  name: 'drums',
  role: 'instrument',
  offlineSpans: true,
  color: '#FF6B1A',
  voices: VOICES,
  surface: { w: 760, h: 240 },
  params,
  pages: [
    ...VOICES.map((name, i) => ({ name, params: VOICE_PARAMS[i]!.map((p) => p.id) })),
    { name: 'MASTER', params: MASTER_PARAMS.map((p) => p.id) },
  ],
  create({ sampleRate: sr }) {
    const noise = new Noise(0x5eed1234);
    const kick = new Kick(sr, noise); const snare = new Snare(sr, noise);
    const ch = new Hat(sr, noise); const oh = new Hat(sr, noise);
    const voices: Voice[] = [kick, snare, ch, oh, new Clap(sr, noise), new Rim(sr, noise), new Tom(sr, noise), new Perc(sr, noise)];
    for (let v = 0; v < 8; v++) for (let s = 0; s < 4; s++) voices[v]!.p[s] = VOICE_PARAMS[v]![s]!.default;
    const active = new Uint8Array(voices.length);
    const gl = new Float64Array(8); const gr = new Float64Array(8);
    let drive = 0.18; let tilt = 0; let width = 0.7; let level = 0.8;
    let lowL = 0; let lowR = 0;
    const lowA = 1 - Math.exp((-TAU * 650) / sr);
    let gLow = 1; let gHigh = 1;
    const place = (): void => {
      for (let v = 0; v < 8; v++) { const p = PANS[v]! * width; gl[v] = 1 - Math.max(0, p); gr[v] = 1 + Math.min(0, p); }
    };
    const setTilt = (): void => { gHigh = Math.pow(2, tilt * 1.3); gLow = Math.pow(2, -tilt * 1.3); };
    place();
    return {
      noteOn(note, vel) {
        const i = note - BASE;
        if (i < 0 || i > 7 || !(vel > 0)) return;
        if (i === 2) oh.choke();
        voices[i]!.trigger(clamp(vel, 0, 1));
      },
      param(id, v) {
        const slot = SLOT.get(id);
        if (slot) { voices[slot[0]]!.p[slot[1]] = v; return; }
        switch (id) {
          case 'drive': drive = clamp(v, 0, 100) / 100; break;
          case 'tone': tilt = clamp(v, -100, 100) / 100; setTilt(); break;
          case 'width': width = clamp(v, 0, 100) / 100; place(); break;
          case 'level': level = clamp(v, 0, 100) / 100; break;
        }
      },
      panic() { for (const v of voices) v.kill(); lowL = lowR = 0; },
      render(out, off, frames) {
        // Events split the render. Voices can end mid-span, but no new voice
        // can start. Keep their original order because they share one noise source.
        let n = 0;
        for (let v = 0; v < voices.length; v++) if (voices[v]!.active) active[n++] = v;
        if (!n && lowL === 0 && lowR === 0) return;
        const g = 1 + drive * 4; const makeup = level / (1 + drive * 1.2);
        for (let i = 0; i < frames; i++) {
          let l = 0; let r = 0;
          for (let a = 0; a < n; a++) {
            const v = active[a]!;
            const voice = voices[v]!;
            if (!voice.active) continue;
            const x = voice.next() * voice.level;
            l += x * gl[v]!; r += x * gr[v]!;
          }
          if (l === 0 && r === 0 && lowL === 0 && lowR === 0) continue;
          lowL += (l - lowL) * lowA; lowR += (r - lowR) * lowA;
          if (Math.abs(lowL) < 1e-12) lowL = 0;
          if (Math.abs(lowR) < 1e-12) lowR = 0;
          const tl = lowL * gLow + (l - lowL) * gHigh; const tr = lowR * gLow + (r - lowR) * gHigh;
          const j = (off + i) * 2;
          out[j] = softclip(tl * g) * makeup;
          out[j + 1] = softclip(tr * g) * makeup;
        }
      },
    };
  },
};
