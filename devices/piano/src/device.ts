import { AcousticIdentity, Biquad, ReportCollector, StableVariation, Variation, clamp, hash32, qualityTier, softclip, type DeviceDefinition, type DeviceProcessor, type PerformanceReport, type QualityTier } from '@wubl/device';
import { Early, Fdn, Sympathetic } from './body.ts';
import { DEFAULTS, noteFx, pages, params } from './params.ts';
import { PRESETS } from './presets.ts';
import { HIGHEST, LOWEST, NO_DAMPER, bodyAt, buildScale, keyHash, lerpCurve, type KeyData } from './scale.ts';

/** Level trim by key (dB), measured so a mf blow reads about as loud as a real grand's across the keyboard. */
/** How far below the prompt sound the aftersound sits (dB), by key: the knee of the two-stage decay. */
const AFTER: readonly (readonly [number, number])[] = [[21, -6], [36, -8], [48, -11], [60, -16], [72, -14], [84, -14], [96, -15], [108, -16]];
const LEVEL: readonly (readonly [number, number])[] = [[21, -6], [36, -5.4], [48, -2.6], [60, -0.3], [72, 6.5], [84, 11], [96, 11.8], [108, 11]];
import { hammerPulse, refDuration, resample } from './hammer.ts';
import { designString, fitDispersion, sectionsFor, type Dispersion, type StringDesign } from './string.ts';

/**
 * piano: a physically modelled acoustic piano.
 *
 * Each key is one to three waveguide strings (two polarisations on the single-string bass keys),
 * stiff (dispersion allpasses fitted to the key's inharmonicity), losing highs faster than lows,
 * slightly mistuned against each other and coupled through the bridge, which takes energy from
 * their in-phase motion: beating and a fast prompt sound over a long aftersound, as in a real piano.
 *
 * The hammer is a felt pulse whose length and shape follow the key and the blow: soft blows are
 * long and round (felted, dark), hard ones short and peaked (the spectrum opens up). It strikes at
 * a point along the string, which notches the partials that point silences. A string still ringing
 * is struck again where it is, not restarted.
 *
 * Dampers fall on release (not above F#6, whose strings have none), the sustain pedal lifts them
 * all (half-pedalling leaves them touching), sostenuto holds the ones already up, una corda moves
 * the hammers onto fewer strings and softer felt. Open strings answer what is played (sympathetic
 * resonance), the soundboard gives the body, and the recording chain places the microphones.
 *
 * Determinism (LI-001 §3.5, §15): every noise burst is seeded by its own event (the note's place in
 * its phrase, or its VAR), never by a running stream; voices end, steal and hand the body its tail at
 * exact samples, so the output does not depend on block size. QUALITY (§16.1) changes only how many
 * dispersion sections and sympathetic strings are computed. Stolen voices and reduced detail are
 * reported `limited` (§13.2, §16.2).
 */

const TAU = 2 * Math.PI;
const MAX_SEC = 16;
const POOL = 72;
const EXC = 8192;
/** A voice ends after this long below the silence threshold (s). */
const QUIET_S = 0.03;
/** The body (soundboard, open strings, room) keeps ringing this long after the last voice (s). */
const TAIL_S = 12;

class Str {
  buf: Float64Array;
  n = 1; c = 0; gl = 0; b = 0; a = 0; m = 0;
  ly = 0; tx = 0; ty = 0;
  readonly ax = new Float64Array(MAX_SEC);
  readonly ay = new Float64Array(MAX_SEC);
  /** Excitation weight (which strings the hammer hits) and how much it radiates. */
  ew = 1; rw = 1;
  constructor(size: number) { this.buf = new Float64Array(size); }
  reset(): void { this.buf.fill(0); this.ly = this.tx = this.ty = 0; this.ax.fill(0); this.ay.fill(0); }
  load(d: StringDesign): void { this.n = d.n; this.c = d.c; this.gl = d.g * (1 + d.b); this.b = d.b; this.a = d.a; this.m = d.m; }
}

class Voice {
  note = -1; age = 0; on = false;
  /** Key down, latched by sostenuto. */
  held = false; sost = false;
  readonly s: Str[];
  ns = 0; w = 0; mask = 0;
  k = 0; // bridge coupling
  f1 = 440;
  readonly exc = new Float64Array(EXC); excLen = 0; excPos = 0;
  /** Damper: per-pass loop gain now and its target; per-pass gain when fully damped. */
  gd = 1; gdTarget = 1; gdDamped = 0.9; gdA = 0.01;
  /** Noise bursts: hammer knock, keybed thump, damper (release) noise. */
  kn = 0; knk = 0; knLp = 0; knA = 0.1;
  th = 0; thk = 0; thPh = 0; thInc = 0;
  rn = 0; rnk = 0; rnLp = 0; rnA = 0.05;
  pl = 1; pr = 1;
  /** Peak-following level (per sample, so it is the same in any block size): steal order, damper noise. */
  env = 0;
  /** Samples in a row below the silence threshold, to free the voice once it is inaudible. */
  quiet = 0;
  fade = 1; fading = false;
  /** This strike's seed and the voice's own noise generator (xorshift32), seeded from it. */
  seed = 0; rs = 1;
  /** DC blocker on what the strings give the bridge (x₁, y₁): the hammer's push leaves a net offset in the loop. */
  dx = 0; dy = 0;
  constructor(size: number) { this.s = [new Str(size), new Str(size), new Str(size)]; this.mask = size - 1; }
  // A stolen note still renders its fade but no longer occupies a playing slot.
  countsTowardPolyphony(): boolean { return this.on && !this.fading; }
}

function takeVoice(voices: readonly Voice[], note: number, poly: number, reports: ReportCollector, frame: number): Voice {
  let live = 0;
  let victim: Voice | undefined;
  let best = Infinity;
  for (const v of voices) {
    if (!v.countsTowardPolyphony()) continue;
    if (v.note === note) return v;
    live++;
    // Prefer released keys, then favour quieter and older voices.
    const score = (v.held ? 1e6 : 0) + v.env * 1e3 + v.age * 1e-3;
    if (score < best) {
      best = score;
      victim = v;
    }
  }
  if (victim && live >= poly) {
    victim.fading = true;
    reports.limited(`VOICES ${poly}: ${victim.held ? 'held' : 'ringing'} note ${victim.note} faded out to play note ${note}`, { note, frame });
  }
  for (const v of voices) if (!v.on) return v;
  let old = voices[0]!;
  for (const v of voices) if (v.age < old.age) old = v;
  reports.limited(`all ${POOL} voices busy: note ${old.note} cut to play note ${note}`, { note, frame });
  old.on = false;
  return old;
}

const pow2 = (x: number): number => { let p = 1; while (p < x) p <<= 1; return p; };
const db = (x: number): number => Math.pow(10, x / 20);
const smooth = (x: number): number => x * x * (3 - 2 * x);
/** The voice's own white noise in [−1, 1). */
const rnd = (v: Voice): number => { let s = v.rs; s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; v.rs = s; return s / 2147483648 - 1; };
const seedOf = (h: number): number => (h >>> 0) || 1;

/** What the piano can tell a host or an agent beyond the protocol (tests read it; phase 0b carries it). */
export interface PianoProcessor extends DeviceProcessor {
  /** Performance report (LI-001 §13.2): `limited` entries for stolen voices and reduced QUALITY. */
  report(opts?: { clip?: string; inferred?: boolean }): PerformanceReport;
}

export const definition: DeviceDefinition = {
  name: 'piano',
  role: 'instrument',
  color: '#E8DCC4',
  params,
  pages,
  noteFx,
  presets: PRESETS,
  surface: { w: 720, h: 300 },
  // Protocol 0.6 (LI-001 §13.1): what it can play. No articulations or performer: a piano is played as written.
  performance: {
    range: { lowest: LOWEST, highest: HIGHEST, comfortable: [LOWEST, HIGHEST] },
    expression: ['pedal', 'halfp', 'soft', 'sost', 'hrd', 'tun', 'pos'],
    polyphony: { physical: 10, unconstrained: true },
    identity: 'serial',
  },
  // Protocol 0.6 (§13.2): `limited` entries for stolen voices and QUALITY SKETCH, from `reports` below.
  reports: true,
  create({ sampleRate: sr }) {
    const p: Record<string, number> = { ...DEFAULTS };
    const size = pow2(Math.ceil(sr / 24) + 64);
    const voices = Array.from({ length: POOL }, () => new Voice(size));
    let clock = 0;
    /** Samples rendered since creation (only differences are used: independent of the render clock). */
    let now = 0;
    /** The body runs until this sample. */
    let tailUntil = 0; let bodyLive = false;
    const quietN = Math.round(QUIET_S * sr); const tailN = Math.round(TAIL_S * sr);
    const envK = Math.exp(-1 / (0.05 * sr));
    /** DC blocker pole (10 Hz): a string's motion at the bridge has no DC; the hammer's net push otherwise lingers as an offset. */
    const dcR = Math.exp((-TAU * 10) / sr);
    // ---- identity, stable per-event variation (§15.1), reports, QUALITY ----
    const stable = new StableVariation(new AcousticIdentity(0, 'felt'), sr);
    const vr = new Variation();
    const reports = new ReportCollector('piano');
    let evFrame = 0;
    let tier: QualityTier = qualityTier(p.quality!);
    const sections = (f1: number): number => {
      const base = sectionsFor(f1);
      return tier === 'PLAY' ? base : tier === 'SKETCH' ? Math.max(1, Math.ceil(base / 2)) : Math.min(MAX_SEC, Math.ceil(base * 1.5));
    };
    const sympRange = (): [number, number] => (tier === 'SKETCH' ? [12, 24] : tier === 'RENDER' ? [0, Sympathetic.MAX] : [0, Sympathetic.COUNT]);

    // ---- scale and per-note designs (cached; rebuilt when what they depend on moves) ----
    let keys: KeyData[] = [];
    let scaleDirty = true;
    const disp = new Map<string, Dispersion>();
    const rebuild = (): void => {
      keys = buildScale(p.size! / 100, p.tune!, p.stretch! / 100, p.temper!, p.root!, p.stiff! / 100);
      scaleDirty = false;
      retuneSymp();
    };
    const keyOf = (n: number): KeyData => { if (scaleDirty) rebuild(); return keys[clamp(Math.round(n), 0, 127)]!; };

    // ---- body ----
    const symp = new Sympathetic(sr);
    const board = new Fdn(sr, [5.3, 7.9, 11.1, 13.7, 17.3, 19.9, 23.1, 29.3], 1.6);
    const room = new Fdn(sr, [37.1, 43.7, 53.3, 61.1, 71.9, 83.3, 97.1, 113.9], 2.2);
    const early = new Early(sr);
    const pre = new Float64Array(pow2(Math.ceil(sr * 0.06) + 2)); let prePos = 0;
    const eq = { l: [] as Biquad[], r: [] as Biquad[] };
    const lidL = new Biquad(sr, 'highshelf', 2500, 0.7, 0); const lidR = new Biquad(sr, 'highshelf', 2500, 0.7, 0);
    const airL = new Biquad(sr, 'highshelf', 9000, 0.7, 0); const airR = new Biquad(sr, 'highshelf', 9000, 0.7, 0);
    const proxL = new Biquad(sr, 'lowshelf', 180, 0.7, 0); const proxR = new Biquad(sr, 'lowshelf', 180, 0.7, 0);
    const distL = new Biquad(sr, 'lowpass', 18000, 0.6); const distR = new Biquad(sr, 'lowpass', 18000, 0.6);
    const roomInLp = { y: 0 };
    /** Pedal mechanism noise: its own generator, seeded per press (down) or release (up). */
    let pedalRs = 1;
    const o2 = new Float64Array(2);
    let mix = { dry: 1, board: 0.5, symp: 0.5, early: 0.2, room: 0.2, gain: 1, preN: 0 };
    let globalNoise = { lvl: 0, k: 0, lp: 0, ph: 0, inc: 0, thump: 0, thk: 0 };

    function retuneSymp(): void {
      // AGE: worn damper felt sits on the strings less firmly, so closed strings still ring a little.
      const age = p.age! / 100;
      for (let i = 0; i < Sympathetic.MAX; i++) {
        const k = keys[Sympathetic.FIRST + i]!;
        symp.tune(i, k.f1, 10 * (p.decay! / 100), 0.08 * (1 + 3 * age * age));
      }
    }
    const setBody = (): void => {
      const b = bodyAt(p.size! / 100);
      const wood = p.wood! / 100; const age = p.age! / 100;
      // The coloration filters are retuned in place: automation moves them without a click.
      if (eq.l.length !== b.peaks.length) {
        eq.l = b.peaks.map(() => new Biquad(sr, 'peak', 1000, 1, 0));
        eq.r = b.peaks.map(() => new Biquad(sr, 'peak', 1000, 1, 0));
      }
      b.peaks.forEach(([f, g, q], i) => { eq.l[i]!.set('peak', f, q, g * (0.4 + 1.2 * wood)); eq.r[i]!.set('peak', f * 1.04, q, g * (0.4 + 1.2 * wood)); });
      // AGE: an old soundboard (dry, loosened) rings on longer: more resonant, not brighter.
      board.set(1 + 0.5 * (p.size! / 100), b.decay * (0.7 + 0.6 * (p.bloom! / 100)) * (0.6 + 0.8 * wood) * (1 + 0.8 * age * age), 0.35);
      const lid = p.lid! / 100;
      lidL.set('highshelf', 2200, 0.7, -12 * (1 - lid)); lidR.set('highshelf', 2200, 0.7, -12 * (1 - lid));
      const dist = p.distance! / 100; const air = p.air! / 100; const inti = p.intimacy! / 100;
      airL.set('highshelf', 9000, 0.7, 2.5 * air - 4 * dist); airR.set('highshelf', 9000, 0.7, 2.5 * air - 4 * dist);
      proxL.set('lowshelf', 180, 0.7, 3 * (1 - dist) * (0.5 + inti) - 1); proxR.set('lowshelf', 180, 0.7, 3 * (1 - dist) * (0.5 + inti) - 1);
      distL.set('lowpass', 19000 - 9000 * dist * dist, 0.6); distR.set('lowpass', 19000 - 9000 * dist * dist, 0.6);
      early.set(0.6 + 1.6 * dist);
      room.set(0.7 + 1.4 * dist * 0.5 + 0.8 * air * 0.5, 0.8 + 2.4 * air + 1.2 * dist, 0.25 + 0.4 * dist);
      mix = {
        dry: (1 - 0.55 * dist) * db(b.trim) * (1 - 0.25 * (1 - lid)),
        board: 0.55 * wood,
        symp: (p.res! / 100) * 0.9 * (1 + 1.5 * (p.age! / 100) * (p.age! / 100)),
        early: (0.12 + 0.5 * dist) * (1 - 0.5 * inti),
        room: (0.04 + 0.5 * air) * (0.4 + 0.9 * dist) * (1 - 0.5 * inti),
        gain: db(p.volume!) * 0.78,
        preN: Math.round(sr * (0.002 + 0.025 * dist)),
      };
    };

    // ---- pedals ----
    let lift = 0;
    let started = false; // dampers lifted by the sustain pedal (0 down on strings … 1 clear)
    let pedalWas = 0;
    const pedalLift = (x: number): number => {
      // HALF PEDAL sets where along the pedal's travel the dampers leave the strings.
      const mid = 0.25 + 0.5 * (p.halfp! / 100);
      return smooth(clamp((x - (mid - 0.2)) / 0.4, 0, 1));
    };

    // ---- note-level state ----
    const pending = new Map<number, Record<string, number>>();
    const queue: { at: number; on: boolean; note: number; vel: number; fx: Record<string, number> | null; seed: number }[] = [];
    /** Keys down, and keys whose dampers sostenuto holds: what opens the sympathetic strings (event-driven). */
    const down = new Uint8Array(128); const sostKey = new Uint8Array(128);

    function dampedGain(v: Voice): number {
      // Per-pass loop gain once the damper sits on the string: −60 dB in DAMPER TIME (lower strings take longer).
      // AGE: worn, hardened damper felt stops some strings more slowly than others.
      const age = p.age! / 100;
      const t = (p.damper! / 1000) * (1 + 1.5 * clamp((60 - v.note) / 40, 0, 1)) * (1 + age * age * (1 + keyHash(v.note, 54 + p.serial! * 97) + 1));
      return Math.pow(10, -3 / (t * v.f1));
    }
    function updateDamper(v: Voice): void {
      let l: number;
      if (v.note >= NO_DAMPER || v.held || v.sost) l = 1;
      else l = lift;
      // A damper only partly lifted still drags: half pedal leaves a residue that rings and fades.
      const gdB = 20 * Math.log10(v.gdDamped) * (1 - l) * Math.pow(10, -2.5 * l);
      v.gdTarget = db(gdB);
    }

    function strike(v: Voice, note: number, velIn: number, fx: Record<string, number> | null, seed: number): void {
      const kd = keyOf(note);
      const fresh = !v.on || v.note !== note;
      const serial = p.serial!;
      const age = p.age! / 100; const age2 = age * age;
      const hx = (salt: number) => keyHash(note, salt + serial * 97);
      vr.set(seed);
      v.seed = seed;
      // Velocity: VARIATION nudges it per strike (seeded by the strike itself, §15.1); TOUCH bends the curve.
      let vel = clamp(velIn, 0.001, 1);
      if (p.vary! > 0) vel = clamp(vel * (1 + 0.18 * (p.vary! / 100) * vr.bipolar('vel')), 0.001, 1);
      // AGE: a tired action delivers less of the hardest blows (softer), and some keys more than others (uneven).
      const vc = Math.pow(vel, Math.pow(2, -p.touch! / 100)) * (1 - 0.22 * age2 * (0.6 + 0.4 * hx(51)));
      const felt = p.felt! / 100; const soft = p.soft! / 100; const warmth = p.warmth! / 100; const inti = p.intimacy! / 100;
      // AGE: hammers worn unevenly (grooved here, compacted there), on average a little softer.
      const H = clamp(1 - 0.9 * warmth + 0.35 * age * hx(3) + 0.15 * age - 0.3 * age2 + (fx?.hrd ?? 0) / 100 * 0.6 - 0.3 * soft, 0, 1.2);
      // AGE: an old piano has drifted out of tune key by key (a few cents at most).
      const f1 = kd.f1 * Math.pow(2, ((p.detune! * hx(11)) + 6 * age2 * hx(52) + (fx?.tun ?? 0)) / 1200);
      v.f1 = f1;
      if (fresh) {
        v.note = note; v.on = true; v.fading = false; v.fade = 1; v.env = 0; v.quiet = 0;
        v.ns = kd.strings === 1 ? 2 : kd.strings;
        // Two or three strings, mistuned by UNISON (and a little by AGE), each its own loop.
        const t60 = kd.t60 * (p.decay! / 100) * (1 + 0.2 * age * hx(5));
        // High partials die faster than low ones (air, internal friction); long bass strings hold them longer.
        const hf = 3.2 * Math.pow(10, -1.3 * (p.hfdamp! / 100 + 0.25 * warmth - 0.2)) * (1 + Math.max(0, (60 - note) / 20));
        const fh = Math.max(4000, f1 * 2.5);
        const bloom = p.bloom! / 100;
        const tFast = Math.min(t60, 60 / (kd.prompt * (1.35 - 0.85 * bloom)));
        // AGE: more of the sound rings on as aftersound (a more resonant, less focused instrument).
        const aft = db(lerpCurve(AFTER, note) + 12 * (bloom - 0.5) + 4 * age2);
        const offs = v.ns === 2 && kd.strings === 1 ? [0, 0.25] : v.ns === 2 ? [-0.5, 0.5] : [0, 0.8, -0.7];
        if (scaleDirty) rebuild();
        // The dispersion fit includes the loss filter's own dispersion (a low-pass sharpens partials too); cached.
        const fit = (b: number): Dispersion => {
          // Fitted from the rounded values it is cached under, so a fit never depends on which note asked first.
          const fq = Math.round(f1 * 4) / 4; const bq = Math.round(kd.B * 1e7) / 1e7; const lq = Math.round(b * 200) / 200; const m = sections(f1);
          const key = `${fq}:${bq}:${lq}:${m}`;
          let d = disp.get(key);
          if (!d) { d = fitDispersion(fq, bq, sr, lq, m); if (disp.size > 1500) disp.clear(); disp.set(key, d); }
          return d;
        };
        for (let i = 0; i < v.ns; i++) {
          const ct = offs[i]! * p.unison! * (1 + 0.5 * age * hx(20 + i)) + age * 0.6 * hx(30 + i);
          const fi = f1 * Math.pow(2, ct / 1200);
          const pol = kd.strings === 1 && i === 1;
          // String 0 carries the prompt sound (the motion the bridge drinks fast); the others ring on as the aftersound.
          const tl = i === 0 ? tFast : t60 * (pol ? 1.3 : 1 + 0.06 * i);
          const des = designString(fi, kd.B, sr, tl, Math.min(tl, hf), fh, fit);
          const s = v.s[i]!;
          s.reset(); s.load(des);
          v.dx = 0; v.dy = 0;
          s.rw = i === 0 ? 1 : aft * (v.ns === 3 ? 0.75 : 1);
        }
        // The bridge drains the strings' in-phase motion: the prompt sound (BLOOM lets more ring on).
        // A little real coupling on top: energy trades between the strings through the bridge.
        v.k = clamp((kd.prompt * 0.08) / (8.686 * f1), 0, 0.02);
        v.gd = 1;
        v.w = 0;
        // Pan: bass to the left from the bench, to the right from the hall; WIDTH scales it.
        const pos = clamp((note - 64) / 44, -1, 1) * (p.width! / 100) * (1 - 2 * (p.position! / 100));
        v.pl = Math.sqrt(0.5 - 0.5 * pos) * Math.SQRT2; v.pr = Math.sqrt(0.5 + 0.5 * pos) * Math.SQRT2;
      }
      v.age = ++clock;
      v.held = true;
      v.gdDamped = dampedGain(v);
      // Una corda: the hammers shift so the last string of each trichord (half of a bichord's second) is missed.
      for (let i = 0; i < v.ns; i++) {
        const s = v.s[i]!;
        s.ew = kd.strings === 1 ? (i === 0 ? 1 : 0.18) : i === v.ns - 1 ? 1 - soft * (v.ns === 3 ? 1 : 0.5) : 1;
      }
      // ---- hammer: simulate the felt against the string, then fit the pulse to this key's contact time ----
      const V = 0.06 + vc;
      const pf = (2.0 + 1.7 * H) * (1 - 0.3 * felt);
      const z = 0.6;
      const ref = refDuration(pf, z); // first: it shares the pulse buffer
      const pulse = hammerPulse(V, pf, z);
      const contactMs = kd.contact * (pulse.t / ref) * (1.38 - 0.7 * vc) * (1.25 - 0.5 * H) * (1 + 2.2 * felt) * (1 + 0.2 * soft);
      const tc = Math.max(2, Math.round((contactMs / 1000) * sr));
      const beta = clamp(kd.strike * (1 + (p.strike! / 100) * 0.8 + ((fx?.pos ?? 0) / 100) * 0.8 + 0.1 * age * hx(9)), 0.02, 0.45);
      const P = Math.max(1, Math.round((beta * sr) / f1));
      // FELT (a moderator strip between hammer and string) also takes the edge off what gets through.
      const fc = Math.min(0.42 * sr, (16000 * Math.pow(10, -1.1 * Math.max(0, warmth - 0.3) * (1 - 0.4 * vc))) / (1 + 6 * felt));
      const a1 = Math.exp((-TAU * fc) / sr);
      const len = Math.min(EXC, tc + P + Math.ceil(sr * 0.002));
      // Loudness: DYNAMICS dB from the softest blow to the hardest (INTIMACY narrows it a little); FELT and una corda quieten.
      const range = p.dyn! * (1 - 0.25 * inti);
      // AGE: uneven key to key (a few dB), and a tired soundboard radiates a little less overall.
      const amp = db(-range * (1 - vc)) * db(-9 * felt - 2.5 * soft + 3.5 * age2 * hx(53) - 2 * age2) * norm(note) * 0.5;
      const e = v.exc; e.fill(0, 0, len);
      resample(pulse, tc, e);
      let y1 = 0;
      for (let i = 0; i < len; i++) { y1 = e[i]! + (y1 - e[i]!) * a1; e[i] = y1 * amp * (sr / f1) * 0.5; }
      // The wave reflected from the near end of the string comes back inverted: the strike-point comb.
      for (let i = len - 1; i >= P; i--) e[i] = e[i]! - 0.9 * e[i - P]!;
      v.excLen = len; v.excPos = 0;
      // ---- noises: the hammer's knock on the board, the key landing on the keybed ----
      // AGE: a worn action is noisier, and loose keys rattle on longer than the rest.
      const mech = 1 + 1.2 * inti + 0.5 * age + 1.5 * age2;
      v.rs = seedOf(hash32(seed, 0x6b6e6f63));
      v.knLp = 0;
      v.kn = (p.hnoise! / 100) * 0.05 * Math.pow(vc, 1.6) * mech * (1 - 0.6 * felt); v.knk = Math.exp(-1 / (0.006 * (1 + 4 * age2 * Math.max(0, hx(55))) * sr));
      v.knA = 1 - Math.exp((-TAU * (500 + 2500 * H) * (1 - 0.75 * felt)) / sr);
      v.th = (p.knoise! / 100) * 0.06 * Math.pow(vc, 1.3) * mech; v.thk = Math.exp(-1 / (0.018 * sr));
      v.thPh = 0; v.thInc = (70 + 40 * hx(13)) / sr;
      updateDamper(v);
    }

    function release(v: Voice): void {
      v.held = false;
      updateDamper(v);
      if (v.note < NO_DAMPER && v.gdTarget < 0.999) {
        // The damper lands: a soft felt thud, louder the more the string is moving.
        const lvl = Math.min(1, v.env * 6);
        const age = p.age! / 100;
        v.rn = (p.rnoise! / 100) * 0.02 * (0.3 + lvl) * (1 + p.intimacy! / 100 + 0.5 * age + 1.5 * age * age);
        v.rnk = Math.exp(-1 / (0.03 * sr)); v.rnA = 1 - Math.exp((-TAU * 450) / sr);
        v.rs = seedOf(hash32(v.seed, 0x72656c73)); v.rnLp = 0;
      }
    }

    /** Level by key, so a mf note reads about as loud across the keyboard. */
    function norm(n: number): number { return db(lerpCurve(LEVEL, n)); }

    function noteOn(note: number, vel: number, fx: Record<string, number> | null, seed: number): void {
      if (note < LOWEST - 12 || note > HIGHEST + 12) return;
      const voice = takeVoice(voices, note, p.poly!, reports, evFrame);
      strike(voice, note, vel, fx, seed);
      down[note] = 1;
      updateSympathetic();
    }
    function noteOff(note: number): void {
      for (const v of voices) if (v.on && v.note === note && v.held) release(v);
      if (note >= 0 && note < 128) down[note] = 0;
      updateSympathetic();
    }

    function setPedal(x: number): void {
      const was = pedalWas; pedalWas = x;
      lift = pedalLift(x);
      for (const v of voices) if (v.on) updateDamper(v);
      // Pedal noise: the mechanism's thump going down, a quieter one coming up, and on the way
      // down the dampers leaving the strings brush them (the open-string swoosh).
      // (Not when the patch is first loaded: a pedal already down at load made no sound.)
      const age = p.age! / 100;
      const amt = started ? (p.pnoise! / 100) * (1 + p.intimacy! / 100) * (1 + 1.2 * age) : 0;
      const down = was < 0.5 && x >= 0.5; const up = was >= 0.5 && x < 0.5;
      if (down) { globalNoise.lvl = 0.012 * amt; globalNoise.thump = 0.03 * amt; }
      else if (up) { globalNoise.lvl = 0.005 * amt; globalNoise.thump = 0.015 * amt; }
      if ((down || up) && amt > 0) { pedalRs = seedOf(hash32(0x706564, down ? 1 : 2, p.serial!)); tailUntil = Math.max(tailUntil, now + tailN); }
      globalNoise.k = Math.exp(-1 / (0.09 * sr)); globalNoise.thk = Math.exp(-1 / (0.04 * sr)); globalNoise.inc = 55 / sr; globalNoise.ph = 0;
      updateSympathetic();
    }
    /** Which open strings may answer: all of them with the pedal, else the pitch classes of keys held down (or by sostenuto). */
    function updateSympathetic(): void {
      symp.base = lift;
      for (let i = 0; i < Sympathetic.MAX; i++) {
        const pc = (Sympathetic.FIRST + i) % 12;
        let o = lift;
        for (let n = pc; n < NO_DAMPER; n += 12) if (down[n] || sostKey[n]) { o = 1; break; }
        symp.open[i] = o;
      }
    }

    const BODY = new Set(['size', 'wood', 'bloom', 'lid', 'distance', 'air', 'intimacy', 'volume', 'res', 'age']);
    const SCALE = new Set(['size', 'tune', 'stretch', 'temper', 'root', 'stiff']);
    setBody();
    { const [lo, hi] = sympRange(); symp.setRange(lo, hi); }

    // ---- render ----
    const L = new Float64Array(8192); const R = new Float64Array(8192); const bridge = new Float64Array(8192);
    function clearBody(): void {
      symp.clear(); board.clear(); room.clear(); early.clear(); pre.fill(0); prePos = 0; roomInLp.y = 0;
      for (const b of [...eq.l, ...eq.r, lidL, lidR, airL, airR, proxL, proxR, distL, distR]) b.reset();
      globalNoise.lvl = 0; globalNoise.thump = 0; globalNoise.lp = 0;
    }
    function renderChunk(out: Float32Array, off: number, frames: number): void {
      let anyVoice = false;
      for (const v of voices) if (v.on) { anyVoice = true; break; }
      if (!anyVoice && now >= tailUntil) { now += frames; return; }
      L.fill(0, 0, frames); R.fill(0, 0, frames); bridge.fill(0, 0, frames);
      // Each voice renders until it ends (at an exact sample); the body rings on for TAIL_S after the last.
      let act = 0;
      for (const v of voices) {
        if (!v.on) continue;
        const n = renderVoice(v, L, R, bridge, frames);
        if (n > act) act = n;
      }
      if (act > 0) tailUntil = Math.max(tailUntil, now + act + tailN);
      const n = Math.min(frames, Math.max(0, tailUntil - now));
      const dry = mix.dry; const bm = mix.board; const sm = mix.symp; const em = mix.early; const rm = mix.room; const g = mix.gain;
      const pmask = pre.length - 1;
      for (let i = 0; i < n; i++) {
        let l = L[i]!; let r = R[i]!;
        const br = bridge[i]!;
        // Pedal mechanism.
        if (globalNoise.lvl > 1e-7 || globalNoise.thump > 1e-7) {
          let s = pedalRs; s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; pedalRs = s;
          const nz = (s / 2147483648 - 1) * globalNoise.lvl; globalNoise.lp += (nz - globalNoise.lp) * 0.08; globalNoise.lvl *= globalNoise.k;
          const th = Math.sin(TAU * globalNoise.ph) * globalNoise.thump; globalNoise.ph += globalNoise.inc; globalNoise.thump *= globalNoise.thk;
          l += globalNoise.lp + th; r += globalNoise.lp * 0.8 + th;
          symp.tick(br * 0.02 + globalNoise.lp * 0.5, o2);
        } else symp.tick(br * 0.02, o2);
        l += o2[0]! * sm; r += o2[1]! * sm;
        board.tick(br * 0.35, o2);
        l += o2[0]! * bm; r += o2[1]! * bm;
        // Soundboard colour, lid, microphones.
        for (let k = 0; k < eq.l.length; k++) { l = eq.l[k]!.process(l); r = eq.r[k]!.process(r); }
        l = lidL.process(l); r = lidR.process(r);
        l = proxL.process(l); r = proxR.process(r);
        const mono = (l + r) * 0.5;
        // Pre-delay (distance), early reflections, then the room.
        pre[prePos] = mono;
        let rp = prePos - mix.preN; if (rp < 0) rp += pre.length;
        const d = pre[rp & pmask]!;
        prePos = (prePos + 1) & pmask;
        early.tick(d, o2); const el = o2[0]!; const er = o2[1]!;
        roomInLp.y += (d - roomInLp.y) * 0.5;
        room.tick(roomInLp.y * 0.25, o2);
        let ol = l * dry + el * em + o2[0]! * rm;
        let or = r * dry + er * em + o2[1]! * rm;
        ol = distL.process(ol); or = distR.process(or);
        ol = airL.process(ol); or = airR.process(or);
        const j = (off + i) * 2;
        out[j] = softclip(ol * g);
        out[j + 1] = softclip(or * g);
      }
      if (n > 0) bodyLive = true;
      // The tail is over: empty the body so the next note starts from a clean, known state.
      if (bodyLive && now + n >= tailUntil) { clearBody(); bodyLive = false; }
      now += frames;
    }

    /** Render one voice into the buses; returns how many samples it sounded (fewer than `frames` if it ended). */
    function renderVoice(v: Voice, L: Float64Array, R: Float64Array, bridge: Float64Array, frames: number): number {
      const ns = v.ns; const mask = v.mask; const kk = v.k / ns;
      const s0 = v.s[0]!; const s1 = v.s[1]!; const s2 = v.s[2]!;
      let w = v.w; let gd = v.gd; const gdt = v.gdTarget; const gda = 1 - Math.exp(-1 / (0.012 * sr));
      let env = v.env; let quiet = v.quiet;
      const fadeK = Math.exp(-1 / (0.0015 * sr));
      let i = 0;
      for (; i < frames; i++) {
        const e = v.excPos < v.excLen ? v.exc[v.excPos++]! : 0;
        gd += (gdt - gd) * gda;
        let sum = 0;
        let o0 = 0; let o1 = 0; let o2_ = 0;
        for (let si = 0; si < ns; si++) {
          const s = si === 0 ? s0 : si === 1 ? s1 : s2;
          const buf = s.buf;
          const d = buf[(w - s.n) & mask]!;
          const ly = s.gl * d - s.b * s.ly; s.ly = ly;
          let x = ly * gd;
          const a = s.a; const ax = s.ax; const ay = s.ay;
          for (let j = 0; j < s.m; j++) { const y = a * (x - ay[j]!) + ax[j]!; ax[j] = x; ay[j] = y; x = y; }
          const y = s.c * (x - s.ty) + s.tx; s.tx = x; s.ty = y;
          if (si === 0) o0 = y; else if (si === 1) o1 = y; else o2_ = y;
          sum += y;
        }
        const drain = kk * sum;
        let outv = 0;
        for (let si = 0; si < ns; si++) {
          const s = si === 0 ? s0 : si === 1 ? s1 : s2;
          const val = (si === 0 ? o0 : si === 1 ? o1 : o2_) - drain + e * s.ew;
          s.buf[w] = val;
          outv += val * s.rw;
        }
        w = (w + 1) & mask;
        const ob = outv - v.dx + dcR * v.dy; v.dx = outv; v.dy = ob;
        // Noises.
        let nz = 0;
        if (v.kn > 1e-7) { v.knLp += (rnd(v) - v.knLp) * v.knA; nz += v.knLp * v.kn; v.kn *= v.knk; }
        if (v.th > 1e-7) { nz += Math.sin(TAU * v.thPh) * v.th * (1 - Math.exp(-v.thPh * 400)); v.thPh += v.thInc; v.th *= v.thk; }
        if (v.rn > 1e-7) { v.rnLp += (rnd(v) - v.rnLp) * v.rnA; nz += v.rnLp * v.rn; v.rn *= v.rnk; }
        let y = ob * 0.12 + nz;
        if (v.fading) { v.fade *= fadeK; y *= v.fade; }
        L[i] = L[i]! + y * v.pl; R[i] = R[i]! + y * v.pr;
        bridge[i] = bridge[i]! + ob * 0.12;
        const ay = y < 0 ? -y : y;
        env = ay > env ? ay : env * envK;
        // The voice ends at an exact sample: faded out, or silent (and its noises spent) for QUIET_S.
        if (v.fading && v.fade < 1e-3) { v.on = false; i++; break; }
        if (v.excPos >= v.excLen && ay < 2e-6 && v.kn < 1e-7 && v.th < 1e-7 && v.rn < 1e-7) { if (++quiet >= quietN) { v.on = false; i++; break; } }
        else quiet = 0;
      }
      v.w = w; v.gd = gd; v.env = env; v.quiet = quiet;
      return i;
    }

    function onNote(note: number, vel: number, fx: Record<string, number> | null, seed: number): void {
      const delay = p.timing! > 0 ? Math.round(((p.timing! / 1000) * sr) * (0.5 + 0.5 * vr.set(seed).bipolar('timing'))) : 0;
      if (delay > 0) { queue.push({ at: delay, on: true, note, vel, fx, seed }); return; }
      noteOn(note, vel, fx, seed);
    }

    const proc: PianoProcessor = {
      reports,
      at(frame) { evFrame = frame; stable.at(frame); },
      noteFx(note, id, value) {
        const m = pending.get(note) ?? {};
        m[id] = value; pending.set(note, m);
      },
      noteOn(note, vel) {
        if (!(vel > 0)) { proc.noteOff!(note); return; }
        const fx = pending.get(note) ?? null; pending.delete(note);
        // The strike's seed: its place in the phrase (or its VAR), and which piano this is (SERIAL NO).
        const seed = hash32(stable.onset(note, fx?.var), p.serial!);
        onNote(note, vel, fx, seed);
      },
      noteOff(note) {
        // An off for a note still waiting in the humanise queue waits as long.
        const q = queue.find((e) => e.on && e.note === note);
        if (q) { queue.push({ at: q.at, on: false, note, vel: 0, fx: null, seed: 0 }); return; }
        noteOff(note);
      },
      panic() {
        for (const v of voices) { v.on = false; v.held = false; v.sost = false; v.kn = v.th = v.rn = 0; }
        queue.length = 0; pending.clear(); down.fill(0); sostKey.fill(0);
        clearBody(); bodyLive = false; tailUntil = now;
        globalNoise = { lvl: 0, k: 0, lp: 0, ph: 0, inc: 0, thump: 0, thk: 0 };
        stable.reset();
        updateSympathetic();
      },
      param(id, x) {
        const spec = params.find((s) => s.id === id);
        if (!spec || !Number.isFinite(x)) return;
        // Stepped parameters (temperament, key, voices, serial, QUALITY) take whole steps only.
        p[id] = clamp(spec.step ? spec.min + Math.round((x - spec.min) / spec.step) * spec.step : x, spec.min, spec.max);
        if (SCALE.has(id)) { scaleDirty = true; disp.clear(); }
        if (id === 'decay') scaleDirty = true;
        if (id === 'age' && !scaleDirty) retuneSymp();
        if (BODY.has(id)) setBody();
        if (id === 'pedal' || id === 'halfp') setPedal(p.pedal! / 100);
        if (id === 'sost') {
          // Sostenuto catches the dampers of keys held at the moment it goes down, and only those.
          const isDown = p.sost! >= 0.5;
          for (let n = 0; n < 128; n++) sostKey[n] = isDown && (down[n] || sostKey[n]) ? 1 : 0;
          for (const v of voices) { if (!v.on) continue; v.sost = isDown ? v.held || v.sost : false; updateDamper(v); }
          updateSympathetic();
        }
        if (id === 'damper' || id === 'age' || id === 'serial') for (const v of voices) if (v.on) { v.gdDamped = dampedGain(v); updateDamper(v); }
        if (id === 'quality') {
          const was = tier; tier = qualityTier(p.quality!);
          if (tier !== was) {
            const [lo, hi] = sympRange(); symp.setRange(lo, hi);
            disp.clear();
            if (tier === 'SKETCH') reports.limited('QUALITY SKETCH: half the dispersion sections per string and 12 sympathetic strings instead of 24 (new notes)', { frame: evFrame });
          }
        }
      },
      render(out, off, frames) {
        started = true;
        let done = 0;
        while (done < frames) {
          let step = frames - done;
          for (const e of queue) if (e.at < step) step = Math.max(0, e.at);
          if (step > 0) { renderChunk(out, off + done, step); done += step; for (const e of queue) e.at -= step; }
          for (let i = 0; i < queue.length;) {
            const e = queue[i]!;
            if (e.at <= 0) { queue.splice(i, 1); if (e.on) noteOn(e.note, e.vel, e.fx, e.seed); else noteOff(e.note); }
            else i++;
          }
        }
      },
      report(opts) { return reports.report(opts); },
    };
    return proc;
  },
};
