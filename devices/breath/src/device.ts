import {
  AcousticIdentity, Biquad, BodyResonator, MechanicalNoise, MicPair, PlayerModel, Radiator, ReportCollector, StableVariation, Variation,
  BreathPerformer, clamp, midiToHz, performerMode, qualityTier, softclip,
  type DeviceDefinition, type DeviceProcessor, type PerformanceShape, type PerformanceSpec, type QualityTier,
} from '@wubl/device';
import { finger, travel, type Fingering } from './fingering.ts';
import { MODELS, noteName, type Model } from './models.ts';
import { ART_NAMES, ART_OPTIONS, DEFAULTS, noteFx, pages, params, type Art } from './params.ts';
import { Voice, type Drive } from './voice.ts';

/**
 * BREATH: woodwinds (LI-001 chapter 09).
 *
 * One player's breath (0a's `BreathPerformer`: reserve, effort, wavering) drives an embouchure, a reed or
 * an air jet, which excites one resonating bore (§9.3). The three excitation families (§9.2) share the
 * bore and the performer: a single reed on a cylinder (the clarinets), a double reed on a cone (oboe, cor
 * anglais, bassoon) and a jet across an open pipe (flutes, the recorder). The note speaks only when the
 * pressure is past the reed's or the jet's oscillation threshold, so soft onsets are slow and fragile and
 * a crescendo brightens the tone as the reed starts to beat (§9.4, §9.7).
 *
 * A woodwind plays one line. Overlapping notes are slurs: the same air keeps flowing and the bore is
 * refingered (§3.4: the airflow is never restarted); separated notes are tongued, phrase openings may be
 * breath attacks. Key noise follows the fingers that actually move (§9.6). Chords are played as written
 * by extra players and reported; HUMAN keeps the top line. Running out of breath is reported, never cut;
 * ASSIST and HUMAN snatch a breath in a long slur instead, and say so (§9.4, §13.2).
 */

const POOL = 8;
/** Notes starting within this of the line's last onset are a chord, not a slur (s). */
const CHORD = 0.03;
/** A rest this long begins a new phrase (s). */
const PHRASE = 0.6;
/** An overlap held this long into the next note is two lines, not a slur (s). */
const LONG_OVERLAP = 0.25;
/** The lip's hold at pianissimo, as a fraction of the reed's opening at forte (see `Voice.lip`). */
const LIP_PP = 0.3;
/** A double reed on a cone needs more of its opening to speak at all; held tighter it falls silent. */
const LIP_PP_CONE = 0.75;
/** How strongly a fresh double-reed note leans toward its own register (see `Voice.aimAt`). */
const AIM = 0.1;
const db = (x: number): number => Math.pow(10, x / 20);
const pick = <T>(list: readonly T[], i: number): T => list[clamp(Math.round(i), 0, list.length - 1)]!;

function shapeOf(m: Model): PerformanceShape {
  return { range: { lowest: m.lowest, highest: m.highest, comfortable: [m.comfortable[0], m.comfortable[1]] }, polyphony: { physical: 1, unconstrained: true } };
}
/** What BREATH can play (protocol 0.5 `hello.performance`). */
export const performance: PerformanceSpec = {
  ...shapeOf(MODELS[2]!),
  articulations: ['tongued', 'legato', 'staccato', 'breath', 'accent', 'flutter'],
  expression: ['pressure', 'prs', 'vibrato', 'vib', 'flow', 'breathy', 'tension', 'legato', 'art', 'var'],
  model: 'model',
  models: Object.fromEntries(MODELS.map((m) => [m.name, shapeOf(m)])),
  identity: 'identity',
  articulationFx: 'art',
  performer: { modes: ['FREE', 'ASSIST', 'HUMAN'], param: 'performer', constraints: ['breath', 'range', 'one line'] },
};

interface Pending { note: number; vel: number; art: number; prs: number; vib: number; seed: number }

export const definition: DeviceDefinition = {
  name: 'breath',
  role: 'instrument',
  color: '#B9C7A2',
  params,
  pages,
  noteFx,
  performance,
  reports: true,
  create({ sampleRate: sr }) {
    const p: Record<string, number> = { ...DEFAULTS };
    let model: Model = MODELS[2]!;
    let identity = new AcousticIdentity(p.identity!, model.title);
    let variation = new StableVariation(identity, sr);
    const vary = new Variation();
    const player = new PlayerModel(new ReportCollector('BREATH', 512));
    const voices: Voice[] = [];
    const lead = (): Voice => voices[0]!;
    const unit = (id: string): number => p[id]! / 100;
    const rel = (id: string): number => p[id]! / 100;
    let tier: QualityTier = 'PLAY';
    const drv: Drive = {
      jet: false, zeta: 0.5, pc: 1, jk: 4, jy0: 0.8, jg: 0.1, jratio: 0.5,
      air: 0.1, airJet: 0.01, nf: 0.3, nq: 1.2, tendency: 0, vibCents: 0, vibPressure: 0, vibHz: 5, direct: 0.1,
    };
    // Per-model derived settings.
    let gammaTh = 0.36; let gammaFf = 0.78;
    let t60Lo = 0.5; let t60Hi = 0.2; let depth = 0.6; let cutoffHz = 1500; let beta = 0.5;
    let master = 1; let toneGain = 1; let directMix = 1; let bodyMix = 0.3; let holeMix = 1; let keyGain = 1;
    let capacity = 10; let stability = 0.7; let lastCap = -1; let lastStab = -1;

    // ---- the recording chain (shared by every voice) ----
    let mic = new MicPair(sr, 5, { size: model.length });
    let radiator = new Radiator(sr, { size: model.radiator, beaming: 0.25, angle: 0.25 });
    const cutLp = new Biquad(sr, 'lowpass', 3000, 0.6); const cutPk = new Biquad(sr, 'peak', 1500, 0.9, 3);
    const formants = [new Biquad(sr, 'peak', 1000, 2, 0), new Biquad(sr, 'peak', 2500, 2, 0)];
    let nFormants = 0;
    const mouthHp = new Biquad(sr, 'highpass', 120, 0.7);
    /** Radiation passes no steady flow: what leaves the bell and holes has no DC and little below the lowest note. */
    const radHp = [new Biquad(sr, 'highpass', 40, 0.7), new Biquad(sr, 'highpass', 40, 0.7)];
    const body = new BodyResonator(sr, 6, 30);
    const mech = new MechanicalNoise(sr, 8);
    const o2 = new Float64Array(2);
    // Inhalation (§9.6): an event-tied noise, never a loop.
    let inLvl = 0; let inEnv = 0; let inK = 0; let inRise = 0; let inLeft = 0; let inWait = -1; let inSeed = 1; let inDur = 0;
    const inBand = new Biquad(sr, 'bandpass', 1100, 0.8);
    let holeShare = 0.5; let holeShareT = 0.5; let lastSeed = 1;
    let frame = 0; let batchFrame = -1;
    let lastOnset = -1e12;
    const batch: Pending[] = [];
    const fxVal = new Float64Array(128 * 4); const fxSet = new Uint8Array(128);
    /** The note a slur moved on from, to tell a slur from two lines when its note-off arrives. */
    let slurFrom = -1; let slurAt = 0; let slurTo = -1;
    /** Articulation of the line's current note (STC releases with the tongue). */
    let leadArt: Art = 'TNG';

    function newBreath(v: Voice): void {
      const nb = new BreathPerformer(sr, identity.member(voices.indexOf(v), 0.7), { capacity, stability }, v === voices[0] ? player : null);
      const ob = v.breath;
      nb.reserve = ob.reserve; nb.effort = ob.effort;
      if (ob.blowing) nb.start(v.dyn, register(v.note), {}, undefined);
      v.breath = nb;
    }
    for (let i = 0; i < POOL; i++) voices.push(new Voice(sr, identity.member(i, 0.7), 10, 0.7, i === 0 ? player : null));

    function register(note: number): number { return clamp((note - model.lowest) / Math.max(1, model.highest - model.lowest), 0, 1); }

    function configure(): void {
      tier = qualityTier(p.quality!);
      const warm = unit('warmth') - 0.5; const age = unit('age'); const life = unit('life');
      const fam = model.family; drv.jet = fam === 'jet';
      // Breath (§9.4): SUPPORT is the player's capacity and steadiness; LIFE lets it waver more.
      capacity = model.breath.capacity * (0.7 + 0.6 * unit('support'));
      stability = clamp(model.breath.stability * (0.75 + 0.5 * unit('support')) - 0.2 * (life - 0.4), 0.2, 0.98);
      // Reed (§9.2): OPENING and FLOW let more air through; TENSION (lip on the reed) closes it sooner and
      // damps it; a harder reed rings higher; WARMTH softens; an old reed is softer and buzzier.
      const reedId = identity.spread('reed', 0, 0.06);
      drv.zeta = model.reed.zeta * (1 + 0.5 * rel('opening')) * (1 + 0.3 * rel('flow')) * (1 - 0.3 * warm) * (1 + 0.15 * age) * (1 + reedId);
      drv.pc = clamp(1 - 0.28 * rel('tension') + 0.2 * rel('opening'), 0.55, 1.4);
      // A harder reed (REED) needs more pressure to close: less beating, a darker tone at the same breath.
      drv.pc = clamp(drv.pc * (1 + 0.22 * rel('reed')) * (1 - 0.1 * age) * (1 + identity.spread('reed-hz', 0, 0.05)), 0.5, 1.6);
      // Jet: REED/JET is its thickness (a thicker jet is less sensitive, rounder); EDGE its offset from the labium (even harmonics).
      drv.jk = 4 * (1 - 0.35 * rel('reed')) * (1 + 0.15 * warm * -1);
      drv.jy0 = model.jet.offset * (1 + 0.8 * rel('edge')) + 0.15 * age * identity.bipolar('jet-offset');
      drv.jg = model.jet.gain;
      drv.jratio = model.jet.ratio * (1 - 0.15 * rel('flow'));
      // Turbulence (AIR): the model's own air, more with FLOW and age, darker with WARMTH.
      const air = model.noise.level * 2 * unit('breathy') * (1 + 0.5 * rel('flow')) * (1 + 0.4 * age);
      drv.air = (drv.jet ? 0.05 : 0.6) * air;
      drv.airJet = drv.jet ? 0.06 * air : 0;
      const nhz = model.noise.hz * (1 - 0.35 * warm);
      drv.nf = 2 * Math.sin((Math.PI * Math.min(nhz, 0.2 * sr)) / sr); drv.nq = 1 / model.noise.q;
      drv.tendency = model.tendency * (1 + 0.5 * rel('tension') * (drv.jet ? -1 : 1));
      // Vibrato depth: the model's natural vibrato at the default (35 %), and a generic one above it.
      const v = unit('vibrato');
      const nat = Math.min(1, v / 0.35); const extra = Math.max(0, (v - 0.35) / 0.65);
      drv.vibCents = model.vibrato.cents * nat + 8 * extra;
      drv.vibPressure = model.vibrato.pressure * nat + 0.07 * extra;
      drv.direct = drv.jet ? 0.08 : 0.06;
      // Bore (§9.5): SHAPE moves the reed between a cone and a cylinder; LOSS the wall losses.
      beta = drv.jet ? 0 : clamp(model.beta + (rel('shape') > 0 ? rel('shape') * (0.5 - model.beta) : rel('shape') * (model.beta - 0.06)), 0.06, 0.5);
      depth = clamp(4 * model.wall * (1 + 0.5 * rel('loss')) * (1 + 0.4 * warm), 0, 0.92);
      const ls = 1 - 0.45 * rel('loss');
      t60Lo = model.t60[0] * ls * (drv.jet ? 1 + 0.3 * rel('shape') : 1); t60Hi = model.t60[1] * ls;
      // Thresholds: the γ that just speaks (raised a little by TENSION for jets: a smaller aperture).
      gammaTh = model.gamma[0]; gammaFf = model.gamma[1];
      // Radiation (§9.5): the tone-hole cutoff shapes what leaves the holes; BELL opens it.
      const fc = model.cutoff * (1 + 0.45 * rel('bell')) * (1 - 0.25 * warm);
      cutoffHz = fc * model.loop;
      cutLp.set('lowpass', Math.min(0.42 * sr, fc * 2.2), 0.6);
      for (const h of radHp) h.set('highpass', 0.6 * midiToHz(model.lowest), 0.7);
      cutPk.set('peak', Math.min(0.42 * sr, fc), 0.9, 2.5 + 2 * rel('bell'));
      nFormants = model.formants.length;
      model.formants.forEach(([hz, g, fq], k) => formants[k]!.set('peak', hz * (1 + identity.spread('formant', k, 0.04)), fq, g * (1 - 0.3 * warm)));
      radiator.set({ size: model.radiator * (1 + 0.5 * rel('bell')), beaming: 0.25, angle: 0.15 + 0.5 * unit('position') * 0 });
      // BODY (§5.1): more of the instrument as an object (bore radiation, wood) against the mouthpiece.
      const b = unit('body');
      bodyMix = tier === 'SKETCH' ? 0 : 0.5 * b;
      directMix = 1.35 - 0.7 * b;
      holeMix = 0.7 + 0.6 * b;
      body.configure({
        identity, detune: 0.04 * (0.5 + age), spread: 2,
        // Each mode's gain is normalised so its peak (≈ gain·T60·sr/6.9 for a one-pole mode) is the model's gain.
        modes: model.body.slice(0, tier === 'SKETCH' ? 0 : 6).map(([hz, t60, g]) => { const t = t60 * (1 + 0.5 * age); return { hz, t60: t, gain: (g * 6.91) / (t * sr) }; }),
        ...(tier === 'RENDER' ? { diffuse: { ms: 9, t60: 0.08 + 0.05 * age, damping: 0.4, level: 0.15 } } : {}),
      });
      keyGain = unit('keys') * model.keys.level * (1 + 0.8 * age);
      master = db(p.volume!) * 0.5;
      // The models' own loudness (their oscillations differ in level): the sound, not the keys or the breath.
      toneGain = db(model.level);
      if (capacity !== lastCap || stability !== lastStab) { lastCap = capacity; lastStab = stability; for (const v2 of voices) newBreath(v2); }
    }

    function newModel(): void {
      const m = pick(MODELS, p.model!);
      if (m === model && identity.seed === Math.trunc(p.identity!)) { configure(); return; }
      const changed = m !== model;
      model = m;
      identity = new AcousticIdentity(p.identity!, model.title);
      variation = new StableVariation(identity, sr);
      lastCap = -1;
      if (changed) {
        for (const v of voices) { v.clear(); v.on = false; v.held = false; v.note = -1; }
        mic = new MicPair(sr, 5, { size: model.length });
        radiator = new Radiator(sr, { size: model.radiator, beaming: 0.25, angle: 0.25 });
        body.clear();
        perspective();
      }
      configure();
    }
    function perspective(): void {
      mic.setSource(0, { x: 0.02 });
      // The open holes radiate from along the body (the lowest notes from the bell, source 2).
      mic.setSource(1, { x: 0.55, spread: 0.2 });
      mic.setSource(2, { x: 1, spread: 0.1 });
      mic.setSource(3, { x: 0.45, mechanical: true });
      mic.setSource(4, { x: 0.5, spread: 0.8 });
      mic.setPerspective({ distance: unit('distance'), position: unit('position'), width: unit('width'), air: unit('air') });
      settleMic();
    }
    /**
     * Let the microphones' smoothed gains and delays reach their targets now (MicPair glides them while it
     * processes, and it is not processed while BREATH is silent): otherwise the first note after a model
     * change or a load would glide in, and a restored instance would differ from the one it was saved
     * from. Then clear what it held. Half a second of silence: done on creation, model change and reset.
     */
    function settleMic(): void {
      for (let i = 0; i < 24000; i++) mic.process(o2);
      mic.clear();
    }

    // ---- per-note design ----
    /** Velocity → the player's dynamic (TOUCH bends the curve), never below what speaks. */
    function dynamicOf(vel: number, prs: number, seed: number): number {
      const e = Math.pow(2, 1.4 * (0.5 - unit('touch')));
      const life = unit('life');
      vary.set(seed);
      const d = 0.2 + 0.8 * Math.pow(clamp(vel, 0, 1), e);
      return clamp(d * (1 + 0.07 * life * vary.normal('dynamic')) * (1 + 0.5 * prs), 0.2, 1.15);
    }
    /** The blowing pressure for a dynamic now (PRESSURE scales it; 0 is no air at all). */
    function gammaOf(dyn: number, note: number): number {
      const f = finger(model, note);
      const th = gammaTh * (f.throat ? 1.04 : 1);
      const d = dyn * unit('pressure');
      // A cone's upper notes jump to the octave if blown hard (a real player uses the octave key and
      // less pressure up there): the forte pressure falls toward the threshold across the range.
      const ff = model.family === 'double' ? th * 1.04 + (gammaFf - th * 1.04) * (1 - 0.75 * register(note)) : gammaFf;
      const g = d < 0.2 ? (th * 1.04 * d) / 0.2 : th * 1.04 + (ff - th * 1.04) * ((d - 0.2) / 0.8);
      return clamp(g, 0, drv.jet ? 1.6 : Math.min(0.97, ff * (model.family === 'double' ? 1.04 : 1.2)));
    }
    /** Tune a voice's bore for a note (`glide` samples > 0 for a slur). */
    function design(v: Voice, note: number, glide: number): Fingering {
      const f = finger(model, note);
      const hz = midiToHz(note) * (p.tune! / 440);
      v.hz = hz; v.period = sr / hz;
      const r = register(note);
      let t60 = t60Lo * Math.pow(t60Hi / t60Lo, r);
      // Throat notes are short tubes vented by small holes: lossy and veiled. Old pads leak on some notes.
      if (f.throat) t60 *= 0.7;
      t60 *= 1 + identity.spread('stuffy', note, 0.12 * (0.3 + unit('age')));
      // A cone is truncated: the missing tip x0 is fixed, so the shorter the sounding tube the larger its
      // share (β = x0 / (x0 + L)). That is what keeps a cone's high notes on their fundamental.
      v.bore.beta = beta >= 0.45 ? beta : Math.min(0.5, beta / (beta + (1 - beta) * Math.pow(2, -(note - model.lowest) / 12)));
      v.bore.tune(hz, t60, depth + (f.throat ? 0.08 : 0), cutoffHz * (f.throat ? 0.8 : 1), glide);
      v.cents = p.length! + identity.spread('tune', note, 2 + 5 * unit('age'));
      v.x = f.x;
      // Lowest notes radiate from the bell; higher ones mostly from the first open holes.
      v.holes = f.extension || f.step === 0 ? 0.1 : clamp(1 - Math.pow(2, -f.step / 5), 0.2, 0.92);
      v.jgain = drv.jg * (model.jet.th0 * Math.exp(-model.jet.slope * (note - model.lowest))) / 0.35;
      v.jlpK = 1 - Math.exp((-2 * Math.PI * model.jet.lp * (1 - 0.25 * (unit('warmth') - 0.5)) * hz) / sr);
      return f;
    }

    function keyNoise(from: number, to: number, seed: number, placing: boolean): void {
      const k = placing ? finger(model, to).closed * 0.35 : travel(model, from, to);
      if (k <= 0 || keyGain <= 0) return;
      vary.set(seed);
      const big = model.keys.hz < 1200;
      const lvl = keyGain * 0.0035 * Math.pow(Math.min(1, k / 7), 0.7) * (placing ? 0.5 : 1);
      mech.trigger({ level: lvl, hz: model.keys.hz * (0.85 + 0.3 * vary.unit('key-hz')), q: 1.4, decay: 0.01 + 0.003 * Math.min(8, k), click: 0.5, thumpHz: big ? 130 + 60 * vary.unit('pad') : 0 }, seed + 7);
    }

    function voiceForExtra(note: number): Voice {
      for (let i = 1; i < POOL; i++) if (!voices[i]!.on) return voices[i]!;
      let old = voices[1]!;
      for (let i = 2; i < POOL; i++) if (voices[i]!.age < old.age) old = voices[i]!;
      if (old.held) player.limited(`${noteName(old.note)} cut short for ${noteName(note)}: every player is busy`, { note: old.note, frame });
      old.clear(); old.on = false; old.held = false;
      return old;
    }

    let onsets = 0;
    /** Range (dB, pp below ff) beyond what the oscillation itself gives, per family; and whether to darken. */
    const SHADE: Record<Model['family'], [number, boolean]> = { single: [9, false], double: [15, true], jet: [7, false] };
    /** A voice's output level and tone for its dynamic (see `Voice.level`). */
    function shade(v: Voice): void {
      const s = clamp((v.dyn * unit('pressure') - 0.2) / 0.8, 0, 1.2);
      const [range, dark] = SHADE[model.family];
      v.level = db(-range * (1 - Math.min(1, s)));
      v.toneK = dark ? 1 - Math.exp((-2 * Math.PI * Math.min(0.45 * sr, v.hz * (3 + 25 * s * s))) / sr) : 1;
    }
    /** The lip's hold on the reed for a dynamic (see `Voice.lip`). */
    function lipOf(dyn: number): number { const s = clamp((dyn * unit('pressure') - 0.2) / 0.8, 0, 1.2); const pp = model.family === 'double' ? LIP_PP_CONE : LIP_PP; return drv.jet ? 1 : pp + (1 - pp) * Math.pow(s, 1.5); }
    /**
     * The extra pressure a player puts behind an onset so a quiet note speaks (§9.4): enough to start at
     * `margin` × the threshold, settling back to the written dynamic (an accent adds more). A soft note
     * held near the threshold is quiet and pure; it would take a second to build from there unaided.
     */
    function kick(v: Voice, margin: number): number {
      const th = gammaTh * (finger(model, v.note).throat ? 1.04 : 1) * unit('pressure');
      // A cone speaks readily from just above its threshold, and a push sends it up a register: no kick.
      if (model.family === 'double') return 0;
      return v.gamma > 0 ? Math.max(0, (th * margin) / v.gamma - 1) : 0;
    }
    /** Start (or re-articulate) a note on a voice. */
    function sound(v: Voice, b: Pending, art: Art, fresh: boolean, hesitant: number): void {
      const tongue = unit('tongue'); const life = unit('life');
      vary.set(b.seed);
      const dyn = dynamicOf(b.vel, b.prs / 100, b.seed) * (hesitant > 0 ? 1 - 0.08 * hesitant : 1);
      // From rest (the player has stopped and the instrument is silent), nothing of the last phrase is
      // left: the fingers are lifted, so the key noise and the radiation do not depend on it.
      const fromRest = !v.on;
      const prevNote = fromRest ? -1 : v.note;
      const ringing = v.on && (v.env > 0 || !v.bore.idle);
      const slur = art === 'LEG' && v.on && v.env > 0;
      const glide = slur ? Math.round(sr * (0.004 + 0.03 * unit('legato')) * (1 + 0.12 * Math.min(12, Math.abs(b.note - prevNote)))) : ringing && prevNote !== b.note ? Math.round(sr * 0.002) : 0;
      if (!ringing) v.clear();
      const f = design(v, b.note, glide);
      v.note = b.note; v.held = true; v.on = true; v.age = ++onsets; v.onFrame = frame;
      v.dyn = dyn; v.gamma = gammaOf(dyn, b.note); v.lip = lipOf(dyn); shade(v);
      v.seedNoise(b.seed);
      v.breath.start(dyn, register(b.note), { note: b.note, frame }, b.seed);
      v.flutter = art === 'FLT' ? 0.35 : 0;
      if (model.family === 'double' && !ringing) v.aimAt(AIM, 0.02);
      // Vibrato: delayed on a fresh breath, carried through a slur.
      const vd = unit('vibrato') > 0 ? 1 + b.vib / 100 : 0;
      v.vibHz = p.rate! * (1 + identity.spread('vib-rate', 0, 0.04) + 0.03 * life * vary.bipolar('vib-rate'));
      v.vibT = clamp(vd, 0, 2);
      if (!slur) { v.vibAmt = 0; v.vibWait = Math.round((p.delay! / 1000) * sr * (1 + 0.2 * life * vary.bipolar('vib-delay'))); v.vibK = 1 - Math.exp(-1 / (0.3 * sr)); }
      const jit = 1 + 0.3 * life * vary.bipolar('attack');
      if (slur) {
        // The air keeps flowing; the fingers change the tube. A big interval or a register change wobbles
        // the oscillation as it re-forms in the new fingering (§9.6, §3.4).
        const moved = travel(model, prevNote, b.note);
        const regChange = finger(model, prevNote).register !== f.register;
        v.slur(clamp(0.08 * moved + (regChange ? 0.35 : 0), 0, 0.7) * (1.2 - unit('legato')), 0.012 + 0.02 * unit('legato'));
        v.attack(0.02, 0, 0);
      } else if (art === 'BRT') {
        // A breath attack: no tongue, the air builds until the reed or jet takes (§9.6).
        // A cone, brought up slowly, starts in its octave: the double reeds' breath attack is a quick,
        // untongued start (the breath is heard in the air noise, not in a slow swell).
        const slow = (0.035 + 0.09 * (1 - dyn)) * jit * (1 + 1.2 * hesitant);
        v.attack(model.family === 'double' ? Math.min(slow, 0.008 + 0.01 * hesitant) : slow, kick(v, 1.15), 0, 0.1 + slow * 1.5);
      } else {
        // Tongued: the tongue leaves the reed (or the lips) with the pressure already behind it.
        const acc = art === 'ACC' ? 1 : art === 'STC' ? 0.4 : 0;
        const tau = (0.009 - 0.006 * tongue) * (1 - 0.3 * acc) * jit * (1 + 2 * hesitant);
        v.attack(Math.max(0.0012, tau), Math.max(kick(v, 1.3 + 0.1 * tongue), 0.12 * acc + 0.05 * tongue * dyn), drv.jet ? 0 : 0.0015 + 0.003 * (1 - tongue), 0.08);
        const burst = (0.25 + 0.6 * tongue) * (0.4 + 0.6 * dyn) * (1 + 0.5 * acc) * (ringing ? 0.7 : 1);
        v.tongue.noise(Math.min(1, burst), { ms: 6 + 6 * (1 - tongue), hz: drv.jet ? 2800 : 1800, q: 0.8, seed: b.seed });
      }
      // The player's pitch settles: a small scoop up to the note, more when soft (§3.2 performance variation).
      if (!slur) v.setScoop(-(2 + 8 * (1 - dyn)) * life * (0.6 + 0.8 * vary.unit('scoop')) * (drv.jet ? 0.6 : 1), 0.05 + 0.05 * (1 - dyn));
      if (v === lead()) {
        holeShareT = v.holes;
        if (fromRest) holeShare = holeShareT;
        // From rest the fingers go down on the keys; within a phrase the keys that change move.
        if (prevNote < 0) keyNoise(-1, b.note, b.seed, true);
        else if (prevNote !== b.note) keyNoise(prevNote, b.note, b.seed, false);
        lastSeed = b.seed;
      }
    }

    /** Decide what the batch of note-ons at one frame is and play it (§6.1). */
    function flush(): void {
      if (batch.length === 0) return;
      batch.sort((a, b) => b.note - a.note);
      const L = lead();
      const where = (n: number) => ({ note: n, frame: batchFrame });
      const chordWithLead = L.held && L.on && batchFrame - L.onFrame < CHORD * sr;
      const playing = (i: number): boolean => i === 0 && !chordWithLead;
      for (let i = 0; i < batch.length; i++) {
        const b = batch[i]!;
        // Range (§13.2): outside the model, HUMAN moves it by octaves into range; otherwise it is played.
        if (b.note < model.lowest || b.note > model.highest) {
          const up = b.note < model.lowest;
          let n = b.note; while (n < model.lowest) n += 12; while (n > model.highest) n -= 12;
          const ok = n >= model.lowest && n <= model.highest;
          const fixed = player.resolve({ ...where(b.note), detail: `${noteName(b.note)} is outside the ${model.title.toLowerCase()}'s range (${noteName(model.lowest)}–${noteName(model.highest)})`, adjustment: ok ? `played an octave ${up ? 'higher' : 'lower'}, as ${noteName(n)}` : 'played as written', severity: 'major', suggestion: 'write it within the range, or choose another model' });
          if (fixed && ok) b.note = n;
        }
        if (!playing(i)) {
          // A second simultaneous note: a woodwind plays one line (§13.2). HUMAN keeps the top line.
          const top = chordWithLead ? Math.max(L.note, batch[0]!.note) : batch[0]!.note;
          const keep = player.resolve({ ...where(b.note), detail: `${noteName(b.note)} sounds with ${noteName(top === b.note ? L.note : top)}: one player plays one note at a time`, adjustment: `${noteName(b.note)} left out (the top line is kept)`, severity: 'major', suggestion: 'give the other notes their own tracks' });
          if (keep) {
            if (chordWithLead && b.note > L.note && i === 0) { const was = L.note; sound(L, b, 'LEG', false, 0); slurFrom = -1; void was; }
            continue;
          }
          const v = voiceForExtra(b.note);
          sound(v, b, artOf(b.art) === 'AUT' ? 'TNG' : artOf(b.art), true, 0);
          continue;
        }
        // The line: infer the articulation when it is not written (§6.1, §9.6).
        let art = artOf(b.art);
        const gap = (batchFrame - L.offFrame) / sr;
        const overlap = L.held && L.on && L.note !== b.note;
        if (art === 'AUT') {
          if (overlap) { art = 'LEG'; player.infer(`overlap: slurred from ${noteName(L.note)} to ${noteName(b.note)}`, where(b.note)); }
          else if (!L.on || gap > PHRASE || L.note < 0) {
            art = b.vel < 0.3 ? 'BRT' : b.vel > 0.88 ? 'ACC' : 'TNG';
            player.infer(`${noteName(b.note)} opens a phrase: ${ART_NAMES[art as Exclude<Art, 'AUT'>]} attack`, where(b.note));
          } else {
            art = 'TNG';
            player.infer(`${noteName(b.note)} ${L.note === b.note ? 'repeated' : gap < 0.02 ? 'joined to the last note' : 'after a short rest'}: tongued`, where(b.note));
          }
        }
        // Breath management (§9.4): a slur the player has no air left for.
        if (art === 'LEG' && L.breath.reserve < 0.12) {
          const snatch = player.resolve({ ...where(b.note), detail: `the slur into ${noteName(b.note)} runs out of breath`, adjustment: `a quick breath before ${noteName(b.note)} (the slur is broken)`, severity: 'minor', suggestion: 'leave a rest to breathe' });
          if (snatch) { art = 'BRT'; L.breath.stop(); L.breath.reserve = Math.min(1, L.breath.reserve + 0.45); L.env *= 0.15; }
        }
        // A breath snatched in a short rest (the inhale still going): the next note hesitates (§9.9).
        let hesitant = 0;
        if (inLeft > 0) {
          hesitant = clamp(inLeft / Math.max(1, inDur), 0.3, 1);
          player.infer(`a breath taken in the short rest before ${noteName(b.note)}: it speaks a little late`, where(b.note));
          inK = Math.exp(-1 / (0.012 * sr)); inLeft = 0; inRise = 0;
        }
        inWait = -1; // no time to breathe before this note: the player carries on
        if (overlap) { slurFrom = L.note; slurAt = batchFrame; slurTo = b.note; } else slurFrom = -1;
        sound(L, b, art, !overlap, hesitant);
        leadArt = art;
        lastOnset = batchFrame;
      }
      batch.length = 0;
      batchFrame = -1;
    }
    const artOf = (x: number): Art => pick(ART_OPTIONS, x);

    function noteOff(note: number): void {
      for (const v of voices) {
        if (!v.held || v.note !== note) continue;
        v.held = false; v.offFrame = frame;
        v.breath.stop();
        const stc = v === lead() && leadArt === 'STC';
        const rls = unit('release');
        v.release(stc ? 0.003 : 0.012 + 0.07 * rls * (0.5 + v.dyn), stc ? 0 : 0.02 * rls * v.gamma * (drv.jet ? 1.5 : 0.6));
        if (stc) v.tongue.noise(0.25, { ms: 4, hz: 2600, q: 0.8, seed: note * 31 + 7 });
        if (v === lead() && v.breath.reserve < 0.8 && unit('inhale') > 0) inWait = Math.round(0.09 * sr);
        return;
      }
      // A note a slur moved on from: if it was held well into the next one, that was two lines.
      if (note === slurFrom) {
        const held = (frame - slurAt) / sr;
        if (held > LONG_OVERLAP) player.limited(`${noteName(note)} ended at ${noteName(slurTo)}: one player sounds one note at a time (written ${held.toFixed(2)} s into it)`, { note, frame: slurAt });
        slurFrom = -1;
      }
    }

    function startInhale(): void {
      const L = lead();
      const deficit = 1 - L.breath.reserve;
      inDur = Math.round((0.22 + 0.55 * deficit) * sr);
      inLeft = inDur; inEnv = 0; inRise = 1 - Math.exp(-1 / (0.07 * sr));
      inK = Math.exp(-1 / (0.1 * sr));
      inLvl = unit('inhale') * 0.03 * Math.sqrt(deficit) * (drv.jet ? 1.3 : 1);
      inSeed = ((lastSeed ^ 0x9e3779b9) >>> 0) || 1;
      inBand.reset();
    }

    // ---- render ----
    let quiet = true;
    function quietChain(): void {
      mech.clear(); mic.clear(); radiator.reset(); body.clear();
      for (const b of [cutLp, cutPk, mouthHp, inBand, ...radHp, ...formants]) b.reset();
      inLvl = 0; inEnv = 0; inLeft = 0; inWait = -1;
    }
    /** Back to a rested player and a silent instrument (panic, and a restored state). */
    function resetAll(): void {
      batch.length = 0; batchFrame = -1; fxSet.fill(0);
      for (const v of voices) { v.clear(); v.on = false; v.held = false; v.note = -1; v.offFrame = -1e12; v.onFrame = -1e12; v.breath.reset(); }
      quietChain(); quiet = true; settleMic();
      slurFrom = -1; leadArt = 'TNG'; lastSeed = 1; onsets = 0;
      variation.reset();
    }
    function renderChunk(out: Float32Array, off: number, frames: number): void {
      const d = drv; const sketch = tier === 'SKETCH';
      let any = mech.active || inLvl > 0 || inWait >= 0;
      for (const v of voices) if (v.on) { any = true; break; }
      if (!any) {
        // Nothing sounding: the breath still recovers in the rest (exact silence), and what little the
        // filters still hold is let go, so the next phrase starts from the same place whatever came before.
        if (!quiet) { quiet = true; quietChain(); }
        for (let i = 0; i < frames; i++) for (const v of voices) v.breath.next();
        return;
      }
      quiet = false;
      for (const v of voices) v.peak = 0;
      const dirG = directMix; const bm = bodyMix; const hm = holeMix; const g = master;
      for (let i = 0; i < frames; i++) {
        let rad = 0; let mouth = 0;
        for (let k = 0; k < POOL; k++) {
          const v = voices[k]!;
          v.tick(d);
          if (v.on) { rad += v.rad * toneGain; mouth += v.mouth * toneGain; }
        }
        // Inhalation between phrases.
        if (inWait >= 0) { if (--inWait < 0) startInhale(); }
        if (inLvl > 0) {
          let s = inSeed; s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; inSeed = s;
          if (inLeft > 0) { inEnv += (1 - inEnv) * inRise; inLeft--; } else { inEnv *= inK; if (inEnv < 1e-6) { inEnv = 0; inLvl = 0; inBand.reset(); } }
          mouth += inBand.process((s / 2147483648 - 1) * inLvl * inEnv);
        }
        // Radiation: the tone-hole lattice's cutoff and the formants shape what leaves the holes and bell.
        let r = radHp[1]!.process(radHp[0]!.process(radiator.process(rad)));
        r = cutPk.process(cutLp.process(r));
        for (let k = 0; k < nFormants; k++) r = formants[k]!.process(r);
        holeShare += (holeShareT - holeShare) * 0.0005;
        const m = mouthHp.process(mouth);
        mic.input(0, m * dirG);
        mic.input(1, r * hm * holeShare);
        mic.input(2, r * hm * (1 - holeShare));
        mic.input(3, mech.next() * 1.0);
        if (!sketch && bm > 0) mic.input(4, body.process(r + 0.3 * m) * bm);
        mic.process(o2);
        const j = (off + i) * 2;
        out[j] = softclip(o2[0]! * g);
        out[j + 1] = softclip(o2[1]! * g);
      }
      for (const v of voices) v.settle();
    }

    const proc: DeviceProcessor = {
      reports: player.report,
      at(f) {
        if (batch.length && f !== batchFrame) flush();
        frame = f;
        variation.at(f);
      },
      noteFx(note, id, value) {
        const k = id === 'art' ? 0 : id === 'prs' ? 1 : id === 'vib' ? 2 : id === 'var' ? 3 : -1;
        if (k < 0 || note < 0 || note > 127) return;
        if (!fxSet[note]) { fxVal.fill(0, note * 4, note * 4 + 4); fxSet[note] = 1; }
        fxVal[note * 4 + k] = value;
      },
      noteOn(note, vel) {
        if (!(vel > 0)) { proc.noteOff!(note); return; }
        if (batch.length && frame !== batchFrame) flush();
        const n = clamp(Math.round(note), 0, 127);
        const has = fxSet[n] === 1;
        const fx = (k: number) => (has ? fxVal[n * 4 + k]! : 0);
        const seed = variation.onset(n, fx(3) || undefined);
        fxSet[n] = 0;
        batch.push({ note: n, vel: clamp(vel, 0, 1), art: fx(0), prs: fx(1), vib: fx(2), seed });
        batchFrame = frame;
      },
      noteOff(note) {
        flush();
        noteOff(clamp(Math.round(note), 0, 127));
      },
      panic() { resetAll(); },
      param(id, x) {
        const spec = params.find((s) => s.id === id);
        if (!spec || !Number.isFinite(x)) return;
        const v = clamp(x, spec.min, spec.max);
        if (p[id] === v) return;
        p[id] = v;
        if (id === 'model' || id === 'identity') { newModel(); return; }
        if (id === 'performer') { player.mode = performerMode(v); return; }
        if (id === 'distance' || id === 'position' || id === 'width' || id === 'air') { mic.setPerspective({ [id]: v / 100 }); return; }
        if (id === 'pressure') {
          // The principal continuous control (§9.7): the air pressure of every sounding note follows it.
          for (const vv of voices) if (vv.on && vv.held) { vv.gamma = gammaOf(vv.dyn, vv.note); vv.lip = lipOf(vv.dyn); shade(vv); vv.breath.setDynamic(clamp(vv.dyn * unit('pressure'), 0, 1)); }
          return;
        }
        configure();
        if (id === 'length' || id === 'tune' || id === 'shape' || id === 'loss') for (const vv of voices) if (vv.on && vv.note >= 0) design(vv, vv.note, Math.round(0.01 * sr));
      },
      render(out, off, frames) {
        flush();
        renderChunk(out, off, frames);
      },
      getState: () => ({ breath: 1 }),
      setState() {
        // A restored project starts rested: full breath, no phrase in progress, fingers at rest.
        resetAll();
      },
    };
    newModel();
    perspective();
    configure();
    return proc;
  },
};

