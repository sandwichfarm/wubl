import {
  AcousticIdentity, Biquad, Radiator, BodyResonator, CouplingMatrix, MechanicalNoise, MicPair, PlayerModel, ReportCollector, StableVariation, Variation,
  clamp, midiToHz, performerMode, qualityDetail, qualityTier, softclip, type DeviceDefinition, type DeviceProcessor, type PerformanceShape, type PerformanceSpec, type QualityTier,
} from '@wubl/device';
import { CHORD, FINGER_NAMES, Fingering, type Assignment, type Finger, type Problem, type Request } from './fingering.ts';
import { MATERIAL, MATERIAL_ORDER, MODELS, PICKUP_ORDER, TECHNIQUE_ORDER, noteName, stringName, type MaterialSpec, type Model, type Pickup, type Technique } from './models.ts';
import { ARTICS, ART_OPTIONS, DEFAULTS, noteFx, pages, params, type Art } from './params.ts';
import { HIST, StringVoice, TICK } from './voice.ts';

/**
 * GUT: plucked strings, bass and acoustic guitar (LI-001 chapter 10).
 *
 * Every string of the chosen instrument exists on its own (§10.3): a stiff waveguide, plucked at a point
 * along it, stopped by a finger or a fret, damped by a resting hand. A fingering layer (§10.4) decides
 * which string and position play each note, keeps the hand where it is, turns overlaps into hammer-ons,
 * pull-offs and slides on a string that is still ringing (§10.10), strums chords as one movement across
 * the strings (§10.11), and reports what cannot be played instead of rewriting it (§13.2).
 *
 * The strings drive a body through the bridge (modes that drain the strings where they couple, so some
 * notes bloom and some die sooner, §10.6), and are heard by a microphone pair (strings, body, the
 * player's hands) and, on electric and hybrid models, by pickups that sense the string at their own
 * position (a comb per pickup on the wave at the bridge), through a passive tone circuit.
 */

/** Excitation scale: a mezzo-forte pluck reads about −18 dBFS RMS. */
const GAIN = 40;
const PHYS = 6;
const EXTRA = 10;
const POOL = PHYS + EXTRA;
/** Natural harmonics a string offers: semitones above the open string → harmonic number. */
const HARMONICS: readonly (readonly [number, number])[] = [[12, 2], [19, 3], [24, 4], [28, 5], [31, 6]];

const db = (x: number): number => Math.pow(10, x / 20);
const pick = <T>(list: readonly T[], i: number): T => list[clamp(Math.round(i), 0, list.length - 1)]!;

/** The live performer state the surface (or a test) can read: which string and fret each voice is on. */
export interface Live { readonly strings: number; readonly notes: Int16Array; readonly frets: Int16Array; hand: number }

/** The last-created instance's live performer state (tests and a future surface read it). Reports go to the shell (protocol 0.5). */
export const reports: { live: Live | null } = { live: null };

/** What GUT can play (protocol 0.5 `hello.performance`), per model: range from the open strings and frets. */
function shapeOf(m: Model): PerformanceShape {
  const lo = m.open[0]!; const hi = m.open[m.open.length - 1]! + m.frets;
  return { range: { lowest: lo, highest: hi, comfortable: [lo, m.open[m.open.length - 1]! + Math.min(12, m.frets)] }, polyphony: { physical: m.open.length, unconstrained: true } };
}
export const performance: PerformanceSpec = {
  ...shapeOf(MODELS[0]!),
  articulations: ['finger', 'thumb', 'pick', 'nail', 'pizzicato', 'slap', 'pop', 'palm', 'harmonic', 'hammer', 'pull', 'slide', 'dead'],
  expression: ['art', 'str', 'pos', 'fgr', 'dir', 'var', 'touch', 'mute', 'legato', 'strum'],
  model: 'model',
  models: Object.fromEntries(MODELS.map((m) => [m.name, shapeOf(m)])),
  identity: 'identity',
  articulationFx: 'art',
  performer: { modes: ['FREE', 'ASSIST', 'HUMAN'], param: 'performer', constraints: ['strings', 'fingering', 'stretch', 'range'] },
};

interface Pending { note: number; vel: number; art: number; str: number; pos: number; fgr: number; dir: number; seed: number }

export const definition: DeviceDefinition = {
  name: 'gut',
  role: 'instrument',
  color: '#C9A27A',
  params,
  pages,
  noteFx,
  performance,
  reports: true,
  create({ sampleRate: sr }) {
    const p: Record<string, number> = { ...DEFAULTS };
    let model: Model = MODELS[0]!;
    let identity = new AcousticIdentity(p.identity!, model.title);
    let variation = new StableVariation(identity, sr);
    const vary = new Variation();
    const board = new Fingering(boardOf(model), sr);
    const player = new PlayerModel(new ReportCollector('GUT', 512));
    const voices = Array.from({ length: POOL }, () => new StringVoice(sr));
    const body = new BodyResonator(sr, 16, 40);
    // Radiation (§10.6): a body radiates its lowest notes inefficiently, which is where a bass's midrange comes from.
    let radiator = new Radiator(sr, { size: model.body.size * 0.35, beaming: 0.2, angle: 0.2 });
    let stringRad = new Radiator(sr, { size: 0.08, beaming: 0, angle: 0 });
    const mech = new MechanicalNoise(sr, 12);
    const coupling = new CouplingMatrix(PHYS, { bound: 0.85 });
    const outs = new Float64Array(PHYS); const feed = new Float64Array(PHYS);
    let mic = new MicPair(sr, 3, { size: model.body.size });
    const o2 = new Float64Array(2);
    const puRes = new Biquad(sr, 'lowpass', 4000, 1.5);
    const live: Live = { strings: PHYS, notes: new Int16Array(POOL).fill(-1), frets: new Int16Array(POOL).fill(-1), hand: 1 };
    reports.live = live;

    // ---- derived settings ----
    let tier: QualityTier = 'PLAY';
    let mat: MaterialSpec = MATERIAL[model.material];
    let pickup: Pickup = model.pickup;
    let blend = model.blend;
    let puGain = 1; let micGain = 1; let master = 1;
    let bodyMic = 1; let directMic = 1;
    let sympathy = 0;
    let frame = 0; let batchFrame = -1;
    let onsets = 0;
    const batch: Pending[] = [];
    const fx = new Float64Array(128 * 6);
    const fxSet = new Uint8Array(128);
    const assigned: Assignment[] = [];
    const problems: Problem[] = [];

    const rel = (id: string): number => p[id]! / 100; // −1 … 1
    const unit = (id: string): number => p[id]! / 100; // 0 … 1
    const strAge = (): number => clamp(model.strage + rel('strage') * (rel('strage') > 0 ? 1 - model.strage : model.strage), 0, 1);
    const tension = (): number => clamp(model.tension + 0.5 * rel('tension'), 0.05, 1);
    const technique = (art: Art): Technique => {
      if (art === 'FNG') return 'FINGER'; if (art === 'THM') return 'THUMB'; if (art === 'PCK') return 'PICK'; if (art === 'NAL') return 'NAIL';
      if (art === 'PIZ') return 'PIZZ'; if (art === 'SLP') return 'SLAP'; if (art === 'POP') return 'POP'; if (art === 'PLM') return 'PALM';
      if (art === 'HRM') return 'HARM';
      const a = ARTICS[clamp(Math.round(p.artic!), 0, ARTICS.length - 1)]!;
      return a === 'AUTO' ? model.technique : (a as Technique);
    };

    function configure(): void {
      tier = qualityTier(p.quality!);
      const m = pick(MATERIAL_ORDER, p.material! - 1);
      mat = p.material! >= 1 ? MATERIAL[m] : MATERIAL[model.material];
      pickup = p.pickup! >= 1 ? pick(PICKUP_ORDER, p.pickup! - 1) : model.pickup;
      const b = rel('blend');
      blend = pickup === 'NONE' ? 0 : clamp(b < 0 ? model.blend * (1 + b) : model.blend + (1 - model.blend) * b, 0, 1);
      // Hybrid capture keeps one loudness: the pickup's level is matched to the microphones'.
      puGain = pickup === 'PIEZO' ? 2.7 : pickup === 'DUAL' ? 1.6 : 2.65;
      // BODY: the share of the instrument as an acoustic object (§5.1).
      const bm = unit('body');
      bodyMic = model.body.level * Math.pow(2, 2.2 * (bm - 0.5)) * 1.3;
      directMic = 0.55 * Math.pow(2, -0.8 * (bm - 0.5));
      micGain = 10;
      master = db(p.volume! + model.level) * 0.85;
      sympathy = tier === 'SKETCH' ? 0 : unit('sympathy');
      // The body: modes per model, WOOD (density and damping), CAVITY (the air mode), identity detune.
      const wood = rel('wood'); const cav = rel('cavity');
      // Each mode's gain is its peak response (a mode of decay T60 rings 1/(1 − r) times its drive at resonance).
      const modes = model.body.modes.slice(0, qualityDetail(tier, { sketch: 5, play: 12, render: 16 })).map(([hz, t60, g], k) => {
        const t = t60 * Math.pow(1.7, wood) * (k === model.body.air ? 1 + 0.3 * cav : 1);
        return {
          hz: k === model.body.air ? hz * (1 - 0.12 * cav) : hz, t60: t,
          gain: 4 * (1 - Math.pow(10, -3 / (t * sr))) * g * (k === model.body.air ? Math.max(0.05, 1 + 0.9 * cav) : 1) * (hz > 400 ? Math.pow(1.4, wood) : 1),
        };
      });
      const d = model.body.diffuse;
      body.configure({ identity, modes, detune: 0.03 * (0.6 + unit('age')), spread: 1.5, ...(tier === 'SKETCH' ? {} : { diffuse: { ms: d.ms, t60: d.t60 * Math.pow(1.5, wood), level: d.level } }) });
      // Sympathetic coupling between the physical strings through the bridge (§10.3, §10.6).
      for (let i = 0; i < PHYS; i++) for (let j = 0; j < PHYS; j++) if (i !== j) coupling.set(i, j, i < model.open.length && j < model.open.length ? 0.004 * sympathy : 0);
      // Pickup electronics: the coil's resonance against the cable, and the tone control (§10.6).
      const tone = clamp(model.tone + 0.5 * rel('tone'), 0, 1);
      const [fr, q] = pickup === 'SINGLE' ? [4800, 2.4] : pickup === 'SPLIT' ? [3500, 2.6] : pickup === 'DUAL' ? [4200, 1.9] : [11000, 0.7];
      puRes.set('lowpass', 650 + (fr - 650) * Math.pow(tone, 1.4), 0.6 + (q - 0.6) * tone);
    }

    function newModel(): void {
      const m = pick(MODELS, p.model!);
      if (m === model && identity.seed === Math.trunc(p.identity!)) return;
      const changed = m !== model;
      model = m;
      identity = new AcousticIdentity(p.identity!, model.title);
      variation = new StableVariation(identity, sr);
      if (changed) {
        for (const v of voices) v.clear();
        board.setBoard(boardOf(model));
        mic = new MicPair(sr, 3, { size: model.body.size });
        radiator = new Radiator(sr, { size: model.body.size * 0.35, beaming: 0.2, angle: 0.2 });
        perspective();
        body.clear();
        puRes.reset();
      }
      configure();
      openStrings();
      bound();
    }
    function perspective(): void {
      mic.setSource(0, { x: 0.22, spread: 0.2 });
      mic.setSource(1, { x: 0.68, spread: 0.75 });
      mic.setSource(2, { x: 0.32, mechanical: true });
      mic.setPerspective({ distance: unit('distance'), position: unit('position'), width: unit('width'), air: unit('air') });
    }
    /** Idle physical strings are tuned open (they answer sympathetically). */
    function openStrings(): void {
      for (let s = 0; s < PHYS; s++) {
        const v = voices[s]!;
        if (s >= model.open.length) continue;
        if (v.note >= 0 || v.wg.active) continue;
        v.string = s; v.ghost = false;
        design(v, s, model.open[s]!, false);
        v.f = v.fOpen; v.glide = 0; v.wobCents = 0;
        v.wg.setContact(model.pluck);
      }
    }

    /** The finger leaves a released string: it is the open string again (designed so, for sympathetic ringing). */
    function lift(v: StringVoice, s: number): void {
      v.since = -1; v.glide = 0; v.wobCents = 0; v.slDur = 0;
      design(v, s, model.open[s]!, false);
      v.wg.setContact(model.pluck);
    }

    /** Tuning of string s, from identity (each string slightly its own) and material irregularity. */
    function openHz(s: number): number {
      const cents = identity.spread('tuning', s, 0.8 + mat.irregular * (0.4 + strAge()));
      return midiToHz(model.open[s]!) * (p.tune! / 440) * Math.pow(2, cents / 1200);
    }

    /** Body coupling at f: notes near a strong body mode lose energy to it sooner (dead and live spots). */
    function bodyDrain(f: number): number {
      let s = 0;
      for (const [hz, , g] of model.body.modes) {
        for (const k of [1, 2]) { const x = (f * k - hz) / (0.06 * hz); s += (g / k) / (1 + x * x); }
      }
      return 1 / (1 + 0.9 * model.body.coupling * (1 + 0.8 * rel('bridge')) * s);
    }

    /** Design string s's waveguide for `note` (keeps what is ringing). */
    /** The string's losses for `note` (§10.8): sustain and how fast the top dies, and its stiffness. */
    function losses(s: number, note: number, f: number, fOpen: number, harmonic: boolean): { t60: number; hf: number; B: number } {
      const age = strAge(); const T = tension(); const warmth = unit('warmth');
      const fret = note - model.open[s]!;
      const stopped = fret > 0 && !harmonic;
      const ref = MATERIAL[model.material];
      let t60 = model.t60 * (mat.sustain / ref.sustain) * Math.pow(midiToHz(model.open[0]!) / f, 0.45);
      t60 *= stopped ? (model.fretted ? 0.92 : 0.62) : 1;
      t60 *= (1 - 0.45 * age) * Math.pow(2, -1.2 * rel('damping')) * (0.82 + 0.3 * T);
      t60 *= 1 - 0.35 * unit('angle') * Math.min(1, model.body.coupling);
      t60 *= bodyDrain(f);
      let hf = (mat.hf / (1 + 5 * age * age)) * (0.55 + 0.9 * (1 - warmth)) * Math.pow(2, -1.2 * rel('damping'));
      hf *= stopped && !model.fretted ? 0.7 : 1;
      const B = model.B[s]! * (mat.B / ref.B) * (1.3 - 0.6 * T) * (stopped ? Math.pow(f / fOpen, 2) : 1);
      return { t60: Math.max(0.05, t60), hf: Math.max(0.01, Math.min(t60, hf)), B };
    }

    /** Bound the sympathetic coupling by the strings' undamped open loops (their largest possible gain, §16.3). */
    function bound(): void {
      let g = 1;
      for (let s = 0; s < model.open.length; s++) {
        const f = openHz(s);
        const { t60 } = losses(s, model.open[s]!, f, f, false);
        g = Math.max(g, 1 / (1 - Math.pow(10, -3 / (t60 * f))));
      }
      coupling.setPeakGain(g);
    }

    /** Design string s's waveguide for `note` (keeps what is ringing). */
    function design(v: StringVoice, s: number, note: number, harmonic: boolean): void {
      const fOpen = openHz(s);
      const f = harmonic ? midiToHz(note) * (p.tune! / 440) * (fOpen / (midiToHz(model.open[s]!) * (p.tune! / 440))) : fOpen * Math.pow(2, (note - model.open[s]!) / 12);
      v.fOpen = fOpen; v.f = f;
      const { t60, hf, B } = losses(s, note, f, fOpen, harmonic);
      v.wg.tune({ frequency: f, t60, t60High: hf, highHz: 3000, inharmonicity: B, sections: qualityDetail(tier, { sketch: 1, play: 3, render: 8 }) });
      // Pickup taps: fixed distances from the bridge, so a fraction of the open string's period (§10.6).
      const P = sr / fOpen;
      const pos = model.pickup === 'NONE' || model.pickup === 'PIEZO' ? 0.2 : model.pupos;
      const pp = rel('pupos');
      if (pickup === 'DUAL') {
        v.d1 = pos * P; v.d2 = pos * 0.58 * P; v.ap = 0.008 * P;
        v.g1 = clamp(1 - pp, 0, 1); v.g2 = clamp(1 + pp, 0, 1);
      } else if (pickup === 'SINGLE' || pickup === 'SPLIT') {
        const stagger = pickup === 'SPLIT' ? (s < model.open.length / 2 ? 1.06 : 0.94) : 1;
        v.d1 = pos * Math.pow(2, -0.9 * pp) * stagger * P; v.d2 = 0; v.ap = (pickup === 'SPLIT' ? 0.014 : 0.009) * P;
        v.g1 = 1; v.g2 = 0;
      } else { v.d1 = 0; v.d2 = 0; v.ap = 0; v.g1 = 1; v.g2 = 0; }
      v.d1 = Math.min(HIST - 8, v.d1); v.d2 = Math.min(HIST - 8, v.d2);
      // Body coupling (BRIDGE) and how much of the string the microphones hear directly.
      v.bg = model.body.coupling * (1 + 0.8 * rel('bridge')) * (0.7 + 0.6 * unit('angle'));
      v.dg = 1;
    }

    const fxAt = (note: number, k: number): number => (fxSet[note]! & (1 << k) ? fx[note * 6 + k]! : 0);

    /** Pluck a string now (§10.5): technique, velocity, position, finger, all decided at the note-on. */
    function pluck(v: StringVoice, a: Assignment, tech: Technique, art: Art, vel: number, posFx: number, seed: number, energy: number): void {
      vary.set(seed);
      const life = unit('life'); const warmth = unit('warmth'); const touch = unit('touch'); const force = unit('force');
      const age = strAge(); const T = tension();
      const s = a.string;
      const harmonic = tech === 'HARM' && HARMONICS.some(([d]) => d === a.fret);
      design(v, s, a.note, harmonic);
      // Velocity is an instruction (§3.3): through TOUCH it sets the energy, the pulse's width, the glide, the noise.
      const vc = Math.pow(clamp(vel, 0.001, 1) * energy, Math.pow(2, (0.5 - touch) * 1.2));
      const range = 20 + 22 * touch;
      const fv = clamp(vc * (0.85 + 0.3 * force) * (1 + 0.1 * life * vary.normal('force')), 0.001, 1);
      // The finger (§10.5, §10.11): its own constant character from the instrument's player.
      const fi = a.finger as Finger;
      const fPos = identity.spread('finger-pos', fi, 0.07); const fWid = identity.spread('finger-width', fi, 0.08); const fF = identity.spread('finger-force', fi, 0.06);
      let width: number; let beta = model.pluck * Math.pow(2, 0.9 * rel('pluck')) * (1 + fPos);
      switch (tech) {
        case 'THUMB': width = 0.85; beta *= 1.15; break;
        case 'PICK': width = 0.06 + 0.12 * (1 - unit('grip')); beta *= 0.85; break;
        case 'NAIL': width = 0.22; break;
        case 'PIZZ': width = 0.6; break;
        case 'SLAP': width = 0.04; beta = 0.27 * model.scale / Math.max(0.6, model.scale); break;
        case 'POP': width = 0.03; beta = 0.29; break;
        case 'PALM': width = 0.5; break;
        case 'HARM': width = 0.75; break;
        default: width = fi === 0 ? 0.8 : 0.48;
      }
      if (tech !== 'SLAP' && tech !== 'POP') width = width + fWid + mat.soft + 0.45 * (warmth - 0.5) + 0.25 * age - 0.2 * (force - 0.5) - 0.25 * rel('pick');
      width = clamp(width + 0.08 * life * vary.normal('width'), 0.01, 1);
      beta = beta * (1 + 0.12 * (warmth - 0.5)) * (1 + 0.06 * life * vary.normal('pos')) + 0.3 * model.pluck * posFx / 50;
      const fOpen = v.fOpen;
      v.wg.setContact(clamp(beta * (v.f / fOpen), 0.03, 0.5));
      const amp = db(-range * (1 - fv)) * (1 + fF) * (tech === 'POP' ? 0.6 : tech === 'SLAP' ? 1.4 : tech === 'HARM' ? 0.55 : 1);
      // The plucking finger touches the string before it lets go: what was ringing there is stopped (§3.4),
      // for about half the time the wave takes to come back from the bridge (the pulse itself is not).
      const cb = clamp(beta * (v.f / fOpen), 0.03, 0.5);
      v.contact = Math.max(1, Math.round(Math.min(0.004 * sr, 0.6 * cb * (sr / v.f)) / TICK));
      if (tech === 'SLAP') v.exc.strike(fv, { hardness: 0.9, contactMs: 0.7 });
      // The width is how slowly the string slips off the finger: even a fleshy pluck lets go within half a millisecond.
      // A harder pluck pulls the string further and it snaps off the finger faster: brighter, not just louder.
      else v.exc.pluck(fv, { width: (0.04 + 0.6 * width) * (1.35 - 0.75 * fv) });
      // A pluck releases a displacement (the pulse is integrated: harmonics fall away); a slap strikes, giving
      // the string a velocity, so its harmonics stay up (§10.5).
      // A pop pulls the string far and lets it snap: the release is sudden, its harmonics fall later.
      const struck = tech === 'SLAP'; const corner = tech === 'POP' ? 4 : 1;
      v.eg = amp * GAIN * (struck ? 0.2 : (2 * Math.PI * corner * v.f) / sr);
      v.rho = struck ? 0 : Math.exp((-2 * Math.PI * corner * v.f) / sr);
      // The release (§3.3): a gentle pluck rolls off a soft fingertip over milliseconds (dark), a hard one
      // snaps off (bright). A pick or a nail lets go faster still.
      v.ra = 1 - Math.exp((-2 * Math.PI * Math.min(0.4 * sr, struck ? 700 * Math.pow(2, 1.5 * fv) : 260 * Math.pow(2, 4.2 * fv) * (1.7 - width))) / sr);
      // Tension modulation (§10.3): a hard pluck starts sharp and settles as the vibration dies.
      v.glide = 16 * fv * fv * mat.glide * (1.35 - T) * (tech === 'SLAP' || tech === 'POP' ? 2.2 : 1) * (harmonic ? 0.3 : 1);
      v.glideK = Math.exp(-TICK / ((0.08 + 0.1 * T) * sr));
      // Continuous life: a fretless or upright finger rolls a little; frets hold the pitch.
      v.wobCents = life * (model.fretted ? 0.35 : 2.2) * (0.6 + age);
      v.wob.reseed(seed);
      // Mutes (§10.10): foam, palm, MUTE, a dead note.
      const mute = Math.max(model.damping, 0.7 * unit('mute'), tech === 'PALM' ? 0.55 : 0, art === 'DED' ? 0.95 : 0);
      v.dampBase = mute; v.alphaBase = tech === 'PALM' || art === 'DED' ? 0.12 : 0.04 * mute;
      v.dampT = v.dampBase; v.alphaT = v.alphaBase; v.since = -1;
      // A silent string is plucked from rest exactly; a ringing one is released from the hand's damping smoothly.
      if (!v.wg.active) { v.damp = v.dampT; v.alpha = v.alphaS = v.alphaT; v.wg.setDamping(v.damp); v.dampSet = v.damp; }
      v.slDur = 0; v.tick = 0;
      // Fret buzz on hard plucks (low action, slack strings, slaps and pops).
      const th = 0.5 + 0.35 * model.action + 0.2 * T - (tech === 'SLAP' || tech === 'POP' ? 0.45 : 0);
      v.buzz = model.fretted || tech === 'SLAP' || tech === 'POP' ? unit('fret') * Math.max(0, fv - th) * 0.9 * model.mech : 0;
      v.buzzK = Math.exp(-TICK / (0.09 * sr));
      v.rs = (seed | 1) >>> 0; v.seed = seed; v.dy = 0; v.dpk = 0; v.dov = 0;
      // Mechanical sound of the plucking hand (§10.9), tied to this event.
      const c = unit('contact') * model.mech;
      if (c > 0) {
        if (tech === 'NAIL' || tech === 'PICK') mech.trigger({ level: c * 0.006 * fv * (tech === 'PICK' ? 1.3 : 1), hz: 3200 + 900 * vary.unit('nail'), q: 1.4, decay: 0.012, click: 0.7 }, seed + 1);
        else if (tech === 'SLAP') mech.trigger({ level: c * 0.03 * fv, hz: 1800, q: 0.8, decay: 0.03, click: 0.9, thumpHz: 85 }, seed + 1);
        else if (tech === 'POP') mech.trigger({ level: c * 0.03 * fv, hz: 2600, q: 1.2, decay: 0.02, click: 1 }, seed + 1);
        else mech.trigger({ level: c * 0.004 * fv * (fi === 0 ? 1.2 : 1), hz: 420 + 260 * vary.unit('flesh'), q: 0.9, decay: 0.025, click: 0.15 }, seed + 1);
      }
      if (model.fretted && a.fret > 0 && unit('fret') > 0) mech.trigger({ level: unit('fret') * 0.0025 * model.mech * (0.5 + fv), hz: 2400, q: 2, decay: 0.006, click: 0.6 }, seed + 2);
    }

    /** A hammer-on, pull-off or slide on a ringing string (§10.10): its energy kept, its length changed. */
    function transition(v: StringVoice, a: Assignment, vel: number, seed: number): void {
      vary.set(seed);
      const s = a.string;
      const fOpen = openHz(s);
      const f = fOpen * Math.pow(2, (a.note - model.open[s]!) / 12);
      const vc = clamp(vel, 0.001, 1);
      const was = v.f;
      v.note = a.note; v.held = true; v.since = -1;
      v.dampT = v.dampBase; v.alphaT = v.alphaBase;
      const c = unit('contact') * model.mech;
      if (a.transition === 'slide') {
        v.slFrom = was; v.slTo = f; v.slT = 0; v.slLast = 0; v.slFretted = model.fretted;
        v.slDur = Math.max(TICK, Math.round(((p.slide! / 1000) * (0.55 + Math.abs(a.note - a.from) / 10)) * sr));
        v.f = f;
        // Friction along the string (§10.9): a zip on wound strings, a whisper on plain ones.
        const wound = model.wound[s] ? 1 : 0.3;
        const lvl = unit('squeak') * model.mech * mat.noise * wound * (0.003 + 0.004 * Math.min(1, Math.abs(a.note - a.from) / 7)) * (0.6 + strAge());
        if (lvl > 0) mech.trigger({ level: lvl, hz: model.wound[s] ? 2200 + 120 * Math.abs(a.note - a.from) : 1200, q: 1.6, decay: (v.slDur / sr) * 1.2 + 0.02 }, seed + 3);
      } else {
        v.f = f; v.slDur = 0;
        // Hammer: the fretting finger lands and adds energy; pull-off: it plucks the string as it leaves.
        const hammer = a.transition === 'hammer';
        v.exc.pluck(vc * (hammer ? 0.35 : 0.6), { width: hammer ? 0.95 : 0.4 });
        v.eg = (hammer ? 0.6 : 0.8) * db(-(20 + 22 * unit('touch')) * (1 - vc)) * GAIN * (2 * Math.PI * f) / sr;
        v.rho = Math.exp((-2 * Math.PI * f) / sr);
        v.ra = 1 - Math.exp((-2 * Math.PI * Math.min(0.4 * sr, 900 * Math.pow(2, 2 * vc))) / sr);
        v.wg.setContact(0.82);
        if (c > 0) mech.trigger({ level: c * (hammer ? 0.006 : 0.004) * vc, hz: hammer ? 900 : 1500, q: 1, decay: 0.012, click: hammer ? 0.5 : 0.3, thumpHz: hammer ? 140 : 0 }, seed + 3);
      }
      v.glide = 0;
    }

    /** Pick a voice for a note that is not on a physical string (an extra, or unconstrained). */
    function freeVoice(from: number): StringVoice {
      let best: StringVoice | null = null; let bs = Infinity;
      for (let i = from; i < POOL; i++) {
        const v = voices[i]!;
        const score = (v.busy() ? 1 : 0) + (v.held ? 1e3 : 0) + v.peak * 10 + v.age * 1e-9;
        if (score < bs) { bs = score; best = v; }
      }
      const v = best!;
      if (v.held && v.note >= 0) player.limited(`${noteName(v.note)} cut short: every voice is in use`, { note: v.note, frame });
      return v;
    }

    function flush(): void {
      if (batch.length === 0) return;
      const at = batchFrame;
      const unconstrained = p.strings! >= 0.5;
      const legato = clamp(unit('legato') * (0.5 + model.legato), 0, 1);
      const reqs: Request[] = batch.map((b) => {
        const art = ART_OPTIONS[clamp(Math.round(b.art), 0, ART_OPTIONS.length - 1)]!;
        let str = b.str >= 1 ? model.open.length - Math.min(model.open.length, Math.round(b.str)) : -1;
        // A natural harmonic is fingered where the string offers it.
        if (technique(art) === 'HARM' && str < 0) {
          for (let s = model.open.length - 1; s >= 0 && str < 0; s--) if (HARMONICS.some(([d]) => b.note - model.open[s]! === d)) str = s;
        }
        return { note: b.note, string: str, art, finger: b.fgr >= 1 ? Math.round(b.fgr) - 1 : -1 };
      });
      const tech0 = technique(reqs[0]!.art);
      const single = tech0 === 'THUMB' || tech0 === 'SLAP' ? 0 : tech0 === 'PICK' ? 1 : -1;
      problems.length = 0;
      board.plan(reqs, at, { legato, unconstrained, fingers: Math.round(p.fingers!), single: single as Finger | -1 }, assigned, problems);
      // Report, and let the performer decide (§13.2): FREE and ASSIST play it as written, HUMAN plays what a player could.
      for (const pr of problems) {
        const where = { note: pr.note, frame: at };
        if (pr.kind === 'conflict' || pr.kind === 'range') {
          const alt = pr.alternative;
          const fix = player.resolve({ ...where, detail: pr.detail, adjustment: alt?.detail ?? 'played as written', severity: 'major', suggestion: pr.kind === 'range' ? 'write it within the instrument, or choose another model' : 'spread the voicing, or set STRINGS to FREE' });
          if (fix && alt) {
            const a = assigned.find((x) => x.note === pr.note && x.ghost);
            if (a) {
              const s = alt.string >= 0 ? alt.string : bestString(alt.note);
              a.note = alt.note; a.string = s; a.fret = alt.note - model.open[s]!; a.ghost = false;
              if (alt.steal) { const v = voices[s]!; if (v.held) v.held = false; }
              board.occupy(s, a.note, at);
            }
          }
        } else if (pr.kind === 'stretch' || pr.kind === 'override') player.report.infeasible(pr.detail, where, pr.kind === 'stretch' ? 'use open strings or a closer voicing' : undefined);
        else player.infer(pr.detail, where);
      }
      // Strum (§10.11): a chord is one movement across the strings, its timing and energy from the hand's motion.
      const strum = p.strum! / 1000;
      const n = assigned.length;
      const order = assigned.map((_, i) => i).sort((x, y) => assigned[x]!.string - assigned[y]!.string || assigned[x]!.note - assigned[y]!.note);
      const delay = new Float64Array(n); const energy = new Float64Array(n).fill(1);
      if (n > 1 && !unconstrained) {
        if (strum > 0) {
          const down = board.strumDirection(Math.round(batch[0]!.dir), Math.round(p.dir!), at);
          const seq = down ? order : order.slice().reverse();
          const first = assigned[seq[0]!]!.string; const span = Math.max(1, model.open.length - 1);
          const pw = down ? 0.72 : 1.18;
          const grip = unit('grip');
          const life = unit('life');
          vary.set(batch[0]!.seed);
          for (let k = 0; k < seq.length; k++) {
            const a = assigned[seq[k]!]!;
            const x = Math.abs(a.string - first) / span;
            delay[seq[k]!] = strum * Math.pow(x, pw) * (1 + 0.06 * life * vary.normal('strum', k)) * sr;
            // The hand's speed where it crosses, and the energy the pick has left.
            const speed = Math.pow(Math.max(0.05, x), (1 - pw)) / pw;
            energy[seq[k]!] = clamp(Math.pow(Math.min(2, speed), 0.25) * Math.pow(0.95 + 0.04 * grip, k) * (down ? 1 : 0.88), 0.3, 1.2);
          }
          player.infer(`${down ? 'down' : 'up'}-strum over ${n} strings in ${Math.round(strum * 1000)} ms`, { note: batch[0]!.note, frame: at });
        } else {
          // Fingers plucking together are not quite together: a few ms, the lowest first, seeded.
          const life = unit('life');
          vary.set(batch[0]!.seed);
          for (let k = 1; k < order.length; k++) delay[order[k]!] = 0.004 * life * vary.unit('together', k) * sr;
        }
      }
      onsets++;
      const shifted = assigned.findIndex((x) => x.shift > 0 && !x.ghost);
      for (let i = 0; i < n; i++) {
        const a = assigned[i]!; const b = batch[i]!;
        const art = ART_OPTIONS[clamp(Math.round(b.art), 0, ART_OPTIONS.length - 1)]!;
        if (a.transition !== 'pluck') {
          const v = voices[a.string]!;
          if (!a.explicit) player.infer(`overlap from ${noteName(a.from)} read as a ${a.transition === 'hammer' ? 'hammer-on' : a.transition === 'pull' ? 'pull-off' : 'slide'} to ${noteName(a.note)} on ${stringName(model, a.string)}`, { note: a.note, frame: at });
          transition(v, a, b.vel, b.seed);
          squeak(a, b.seed);
          continue;
        }
        const v = unconstrained || a.ghost ? freeVoice(unconstrained ? 0 : PHYS) : voices[a.string]!;
        if (v.note !== a.note && v.held && !unconstrained && !a.ghost) v.held = false;
        v.string = a.string; v.ghost = a.ghost || unconstrained; v.note = a.note; v.held = true; v.age = onsets;
        const tech = technique(art);
        const d = Math.round(delay[i]!);
        const seed = b.seed;
        if (d <= 0) pluck(v, a, tech, art, b.vel, b.pos, seed, energy[i]!);
        else {
          // Remember what to pluck when the hand gets there.
          v.wait = d; waiting.set(v, { a: { ...a }, tech, art, vel: b.vel, pos: b.pos, seed, energy: energy[i]! });
        }
        if (i === shifted) squeak(a, seed);
        live.notes[voices.indexOf(v)] = a.note; live.frets[voices.indexOf(v)] = a.fret;
      }
      live.hand = board.hand;
      batch.length = 0;
      batchFrame = -1;
    }
    const waiting = new Map<StringVoice, { a: Assignment; tech: Technique; art: Art; vel: number; pos: number; seed: number; energy: number }>();

    function bestString(note: number): number {
      let best = 0; let bc = Infinity;
      for (let s = 0; s < model.open.length; s++) { const c = board.cost(s, note, board.hand); if (c < bc) { bc = c; best = s; } }
      return best;
    }

    /** The fretting hand moving along a string (§10.9): a large shift on a wound string squeaks, a string change barely does. */
    function squeak(a: Assignment, seed: number): void {
      if (a.shift <= 0 || a.ghost) return;
      const lvl = unit('squeak') * model.mech * mat.noise * (model.wound[a.string] ? 1 : 0.25) * Math.min(1, a.shift / 8) * 0.006 * (0.6 + strAge());
      if (lvl > 1e-6) mech.trigger({ level: lvl, hz: model.wound[a.string] ? 2600 : 1400, q: 1.3, decay: 0.03 + 0.01 * Math.min(12, a.shift) }, seed + 5);
    }

    function release(note: number): void {
      board.release(note, frame);
      for (const v of voices) {
        if (v.note !== note || !v.held) continue;
        v.held = false;
        if (v.wait > 0) continue; // plucked when the hand gets there, then released
        mute(v);
      }
    }
    function mute(v: StringVoice): void {
      // The finger lifts and the hand mutes: damping grows over a few ms, never a cut (§10.10).
      v.dampT = Math.max(v.dampBase, 0.85); v.alphaT = 0.15; v.since = 0;
      const r = unit('release') * model.mech;
      if (r > 0 && v.peak > 1e-5) mech.trigger({ level: r * (0.0015 + 0.02 * Math.min(0.2, v.peak)), hz: 700, q: 0.9, decay: 0.03, thumpHz: model.family === 'upright' ? 70 : 0 }, (v.seed + 7) | 0);
    }

    // ---- render ----
    const DCR = 1 - (2 * Math.PI * 8) / sr;
    const FLESH = 1 - Math.exp((-2 * Math.PI * 1500) / sr);
    const dcB = { x: 0, y: 0 }; const dcD = { x: 0, y: 0 }; const dcP = { x: 0, y: 0 };
    let anyHeldNow = false;
    function renderFrames(out: Float32Array, off: number, frames: number): void {
      anyHeldNow = false;
      for (const v of voices) if (v.held) { anyHeldNow = true; break; }
      const nPhys = model.open.length;
      const symp = sympathy > 0;
      const pu = pickup !== 'NONE' && blend > 0;
      const piezo = pickup === 'PIEZO';
      const acoustic = 1 - blend;
      const pGain = puGain * blend;
      const restDamp = 0.8;
      for (let i = 0; i < frames; i++) {
        if (symp) coupling.apply(outs, feed);
        let direct = 0; let bridge = 0; let pickupSum = 0; let exc = 0;
        for (let k = 0; k < POOL; k++) {
          const v = voices[k]!;
          if (v.wait >= 0) {
            if (v.wait === 0) { const w = waiting.get(v); if (w) { pluck(v, w.a, w.tech, w.art, w.vel, w.pos, w.seed, w.energy); waiting.delete(v); if (!v.held) mute(v); } v.wait = -1; }
            else v.wait--;
          }
          // Sympathetic drive below −180 dBFS does not wake a silent string (strings cannot trade dust forever).
          let fd = symp && k < nPhys ? feed[k]! : 0;
          if (fd < 1e-9 && fd > -1e-9 && !v.wg.active) fd = 0;
          if (!v.wg.active && !v.exc.active && v.ei === 0 && v.rl === 0 && fd === 0 && v.buzz === 0) { if (k < PHYS) outs[k] = 0; continue; }
          if (!v.wg.active && !v.exc.active && !v.held && !v.ghost && k < nPhys) {
            // A silent string woken by its neighbours starts from rest exactly: open, and as damped as the hand leaves it.
            if (v.f !== v.fOpen || v.since >= 0) lift(v, k);
            const d = anyHeldNow ? 0 : restDamp;
            v.dampT = v.damp = d; v.alphaT = v.alpha = v.alphaS = anyHeldNow ? 0 : 0.5; v.wg.setDamping(d); v.dampSet = d; v.tick = 0;
          }
          if ((v.tick++ & (TICK - 1)) === 0) {
            const crossed = v.control();
            if (crossed > 0 && unit('fret') > 0) mech.trigger({ level: unit('fret') * 0.0012 * model.mech, hz: 2600, q: 2, decay: 0.005, click: 0.5 }, (v.seed + 11 * crossed) | 0);
            // Lift a released finger: the string returns to its open length, damped by the resting hand.
            if (!v.held && v.since > Math.round((0.12 * sr) / TICK) && !v.ghost && k < nPhys && v.slDur === 0) {
              lift(v, k);
              v.dampT = anyHeldNow ? 0 : restDamp; v.alphaT = anyHeldNow ? 0 : 0.5;
            } else if (!v.held && v.since < 0 && k < nPhys && !anyHeldNow && v.dampT < restDamp) { v.dampT = restDamp; v.alphaT = 0.5; }
            else if (!v.held && v.since < 0 && k < nPhys && anyHeldNow && v.note >= 0 && v.dampT > 0 && !v.ghost) { v.dampT = 0; v.alphaT = 0; }
          }
          const raw = v.exc.next() * v.eg;
          const ie = (v.ei = v.ei * v.rho + raw);
          let e = (v.rl += v.ra * (ie - v.rl));
          if (raw === 0 && ie < 1e-12 && ie > -1e-12 && e < 1e-12 && e > -1e-12) { v.ei = 0; v.rl = 0; e = 0; }
          if (v.dampSet !== v.damp) { let d = v.dampSet + (v.damp - v.dampSet) * 0.0625; if (Math.abs(v.damp - d) < 1e-7) d = v.damp; v.dampSet = d; v.wg.setDamping(d); }
          if (v.alphaS !== v.alpha) { let d = v.alphaS + (v.alpha - v.alphaS) * 0.0625; if (Math.abs(v.alpha - d) < 1e-7) d = v.alpha; v.alphaS = d; }
          const a = v.contact > 0 ? 0.5 : v.alphaS;
          // The finger is soft: it damps what it touches through its flesh (≈ 1.5 kHz), not as a hard point.
          const cv = a > 1e-4 ? v.wg.contactVelocity() : 0;
          let cl = (v.cvl += FLESH * (cv - v.cvl));
          if (cv === 0 && cl < 1e-12 && cl > -1e-12) cl = v.cvl = 0;
          let y = v.wg.process(e + fd - a * cl);
          if (v.buzz > 0) {
            // Fret buzz (§10.9): the string's widest swings strike the frets. Its displacement (the running
            // sum of what it sends the bridge) is clipped at the gap; the clipped corners, once a period with
            // a little rattle, are broadband and gone as the swing narrows.
            let s = v.rs; s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; v.rs = s;
            const dy = (v.dy = v.dy * 0.999 + y);
            const ad = dy < 0 ? -dy : dy;
            v.dpk = ad > v.dpk ? ad : v.dpk * 0.9998;
            const g = v.dpk * (1 - Math.min(0.6, v.buzz));
            const over = dy > g ? dy - g : dy < -g ? dy + g : 0;
            y += (over - v.dov) * 2.5 * Math.min(1, 2 * v.buzz) * (1 + 0.4 * (s / 2147483648 - 1));
            v.dov = over;
          } else if (v.dy !== 0) { v.dy = 0; v.dpk = 0; v.dov = 0; }
          if (k < PHYS) outs[k] = y;
          v.hist[v.hw] = y; v.hw = (v.hw + 1) & (HIST - 1);
          direct += y * v.dg; bridge += y * v.bg; exc += raw;
          if (pu) {
            if (piezo) pickupSum += y * 1.4 + 0.2 * raw;
            else {
              let t = v.g1 * (y - (v.ap > 0 ? 0.5 * (v.tap(v.d1 - v.ap) + v.tap(v.d1 + v.ap)) : v.tap(v.d1)));
              if (v.g2 > 0) t += v.g2 * (y - 0.5 * (v.tap(v.d2 - v.ap) + v.tap(v.d2 + v.ap)));
              pickupSum += t + 0.25 * raw;
            }
          }
          const ay = y < 0 ? -y : y;
          v.peak = ay > v.peak ? ay : v.peak * 0.9995;
          if (v.peak < 1e-9) v.peak = 0;
        }
        const m = mech.next();
        // DC blockers (≈ 8 Hz): a released displacement leaves a slow offset on the string that nobody hears.
        const bx = bridge; bridge = bridge - dcB.x + DCR * dcB.y; dcB.x = bx; dcB.y = bridge = Math.abs(bridge) < 1e-30 ? 0 : bridge;
        const dx = direct; direct = direct - dcD.x + DCR * dcD.y; dcD.x = dx; dcD.y = direct = Math.abs(direct) < 1e-30 ? 0 : direct;
        if (piezo) { const px = pickupSum; pickupSum = pickupSum - dcP.x + DCR * dcP.y; dcP.x = px; dcP.y = pickupSum = Math.abs(pickupSum) < 1e-30 ? 0 : pickupSum; }
        const b = body.process(bridge * 0.5);
        let l = 0; let r = 0;
        if (acoustic > 0) {
          mic.input(0, (stringRad.process(direct * directMic) + 0.35 * exc) * micGain);
          mic.input(1, radiator.process(b * bodyMic) * micGain);
          mic.input(2, m);
          mic.process(o2);
          l = o2[0]! * acoustic; r = o2[1]! * acoustic;
        }
        if (pu) {
          let x = puRes.process((pickupSum + m * 0.6 * mat.noise) * pGain);
          x = x / (1 + 0.15 * Math.abs(x));
          l += x; r += x;
        }
        const j = (off + i) * 2;
        out[j] = softclip(l * master);
        out[j + 1] = softclip(r * master);
      }
    }

    const proc: DeviceProcessor = {
      reports: player.report,
      at(f) {
        if (batch.length && f !== batchFrame) flush();
        frame = f;
        variation.at(f);
      },
      noteFx(note, id, value) {
        if (note < 0 || note > 127) return;
        const k = id === 'art' ? 0 : id === 'str' ? 1 : id === 'pos' ? 2 : id === 'fgr' ? 3 : id === 'dir' ? 4 : id === 'var' ? 5 : -1;
        if (k < 0 || !Number.isFinite(value)) return;
        fx[note * 6 + k] = value; fxSet[note] = fxSet[note]! | (1 << k);
      },
      noteOn(note, vel) {
        if (!(vel > 0)) { proc.noteOff!(note); return; }
        if (note < 0 || note > 127) return;
        if (batch.length && frame !== batchFrame) flush();
        const seed = variation.onset(note, fxAt(note, 5) || undefined);
        batch.push({ note, vel, art: fxAt(note, 0), str: fxAt(note, 1), pos: fxAt(note, 2), fgr: fxAt(note, 3), dir: fxAt(note, 4), seed });
        batchFrame = frame;
        fxSet[note] = 0;
      },
      noteOff(note) {
        flush();
        release(note);
      },
      panic() {
        batch.length = 0; batchFrame = -1; waiting.clear();
        for (const v of voices) v.clear();
        body.clear(); mech.clear(); mic.clear(); puRes.reset(); radiator.reset(); stringRad.reset();
        dcB.x = dcB.y = dcD.x = dcD.y = dcP.x = dcP.y = 0;
        board.reset(); variation.reset();
        fxSet.fill(0);
        outs.fill(0); feed.fill(0);
        openStrings();
      },
      param(id, x) {
        const spec = params.find((s) => s.id === id);
        if (!spec || !Number.isFinite(x)) return;
        flush();
        p[id] = clamp(x, spec.min, spec.max);
        if (id === 'model' || id === 'identity') { newModel(); return; }
        if (id === 'distance' || id === 'position' || id === 'width' || id === 'air') { mic.setPerspective({ [id]: p[id]! / 100 }); return; }
        if (id === 'performer') { player.mode = performerMode(p.performer!); return; }
        configure();
        if (id === 'tune' || id === 'material' || id === 'strage' || id === 'tension' || id === 'quality') openStrings();
        bound();
      },
      render(out, off, frames) {
        flush();
        renderFrames(out, off, frames);
      },
      // The instrument is its parameters; the performer's state is not saved. A load puts the hand at rest.
      getState: () => ({ gut: 1 }),
      setState() {
        batch.length = 0; batchFrame = -1; waiting.clear(); board.reset(); variation.reset();
        // Strings at rest go back to rest exactly (what is still sounding keeps sounding).
        for (const v of voices) if (!v.held && v.peak < 1e-4) v.clear();
        openStrings();
      },
    };
    perspective();
    configure();
    openStrings();
    bound();
    void FINGER_NAMES; void CHORD; void TECHNIQUE_ORDER;
    return proc;
  },
};

function boardOf(m: Model) {
  return { open: m.open, frets: m.frets, fretted: m.fretted, span: m.span, hand: m.hand };
}
