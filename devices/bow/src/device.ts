import {
  AcousticIdentity, Biquad, BodyResonator, CouplingMatrix, Ensemble, MicPair, OrganicModulator, PlayerModel, Radiator,
  ReportCollector, StableVariation, Variation, Waveguide, clamp, hash32, midiToHz, performerMode, qualityDetail, qualityTier, softclip,
  type BodyMode, type DeviceDefinition, type DeviceProcessor, type QualityTier,
} from '@wubl/device';
import { FAMILIES, MODELS, physicalPlayers, sections, type Family, type Model } from './models.ts';
import { ARTICULATIONS, ARTICULATION_NAMES, DEFAULTS, noteFx, pages, params } from './params.ts';
import { PRESETS } from './presets.ts';

/**
 * BOW: bowed strings and string sections (LI-001 chapter 8).
 *
 * Every player holds a bow and four strings. A string is a digital waveguide split at the bow's contact
 * point (`Waveguide.setContact`); the bow drives it through stick-slip friction (`Friction`), so the
 * Helmholtz motion, its brightness and its failures come out of the interaction, never out of a
 * waveform. Bow speed, bow force and the contact point are placed in Schelleng's playable window
 * (F_min ∝ v/β², F_max ∝ v/β): too light gives the airy surface sound, too heavy the raucous one.
 * The bridge (its "hill") and a body of measured modes (`BodyResonator`) give the instrument; a
 * `Radiator` and a `MicPair` record it.
 *
 * The player is a performer, not an envelope: a bow with a direction, a position along the hair and a
 * remaining travel that runs out (automatic bow changes in long notes), a left hand that chooses the
 * string and position (fingering), slurs connected notes without a new attack, slides only sometimes,
 * and a vibrato that starts late, grows and wavers. A section is several such players (`Ensemble`)
 * with their own instruments, bows, timing, intonation and vibrato, sharing one written part.
 *
 * Decisions (articulation, bow direction, fingering, divisi, onsets) are made at note-on from the
 * written notes and the performer's state, never from QUALITY; QUALITY only decides how many of the
 * players are modelled physically and how detailed the body is (§16).
 */

const MAXP = 16;
const NSTR = 4;
const LN2C = Math.LN2 / 1200;
const TAU = 2 * Math.PI;
const CHORD = 0.03; // notes this close together are one chord (seconds)
const RESET = 1.0; // after this long off the string, a player starts afresh (seconds)
const FINGER = 0.005; // a finger landing on a ringing string (seconds)
const RETAKE = 0.25; // time to lift the bow and retake it (seconds)
const PHRASE = 1.5; // a rest this long starts a new phrase (seconds)
const SILENT = 1e-9;

const A = Object.fromEntries(ARTICULATIONS.map((a, i) => [a, i])) as Record<(typeof ARTICULATIONS)[number], number>;

/** A written note (what the part says), shared by every player who plays it. */
interface Written {
  /** The key that was played (note-offs find it by this) and the note sounded (moved by octaves in ASSIST). */
  readonly key: number;
  note: number;
  readonly vel: number;
  readonly seed: number;
  readonly frame: number;
  art: number;
  readonly dir: number; readonly str: number; readonly sld: number; readonly pos: number;
  held: boolean;
  /** The written note this one took over from (a legato transition), and the one that took over from it. */
  from: Written | null;
  by: Written | null;
  /** Inferred articulation (no explicit instruction). */
  inferred: boolean;
}

class Str {
  readonly wg: Waveguide;
  /** Rosin grain (xorshift state), reseeded per instrument string. */
  grain = 1;
  open = 48; openHz = 130.8;
  fingered = false;
  /** Pitch the finger stops, Hz (no vibrato), and a glide from → to over gN frames. */
  base = 130.8; from = 130.8; to = 130.8; gN = 0; gI = 0;
  hz = 0;
  /** The pitch ratio (vibrato, intonation) it had when last sounding: a released string keeps it. */
  lastR = 1;
  /** Bow presence on this string, now and target (string crossings fade it). */
  bow = 0; bowT = 0;
  /** The note it sounds for the player (−1: none). */
  note = -1;
  /** How much vibrato reaches it: 1 stopped, ~0.1 open (only sympathetic motion), harmonics less. */
  vib = 1;
  harmonic = 1;
  beta = 0.1;
  t60 = 2;
  /** Frames until the finger lifts after a release (then it is an open string again). */
  reopen = -1;
  // A pluck: raised-cosine pulse of plLen frames, with the plucking-point comb at plComb.
  plI = 0; plLen = 0; plComb = 0; plArea = 0;
  out = 0;
  /** Peak level, decaying (to tell a string still ringing from one at −100 dB). */
  lev = 0;
  constructor(sr: number) { this.wg = new Waveguide(sr, 18, 1); }
  get on(): boolean { return this.wg.active || this.bow > 0 || this.bowT > 0 || this.plI < this.plLen + this.plComb; }
  pluck(): number {
    let x = 0; const i = this.plI++;
    if (i < this.plLen) { const s = Math.sin((Math.PI * (i + 0.5)) / this.plLen); x += this.plArea * s * s; }
    const j = i - this.plComb;
    if (this.plComb > 0 && j >= 0 && j < this.plLen) { const s = Math.sin((Math.PI * (j + 0.5)) / this.plLen); x -= this.plArea * s * s; }
    return x;
  }
}

class Player {
  readonly s: Str[];
  index = 0;
  family: Family = FAMILIES.cello;
  part = 0;
  ident: AcousticIdentity = new AcousticIdentity(42, 'bow');
  pan = 0; timing = 0; tuning = 0; dyn = 1; rateK = 1; depthK = 1;
  // The written notes it plays now, per string (null: none).
  readonly voice: (Written | null)[] = [null, null, null, null];
  /** The note that started its current stroke. */
  w: Written | null = null;
  lastString = -1; lastNote = -1;
  // Bow (§8.4): direction (+1 down, −1 up), position along the hair (0 frog … 1 tip), speed (m/s).
  dir = 1; pos = 0.06; v = 0; vT = 0; vA = 0; invLen = 0;
  bowing = false; releasing = 0; relK = 0; relFK = 0; Frel = 0;
  F = 1; Fenv = 1; FA = 0; bite = 0; biteK = 0;
  beta = 0.1; d = 0.5; vlev = 1;
  art = 1; explicit = false; toldBow = false;
  chg = 0; chgN = 1; flipped = false;
  sp = 0; spN = 0;
  trem = 0; tremR = 12;
  strokeAt = -1e12; lastBow = -1e12;
  /** Friction: breakaway velocity relative to the bow speed (∝ bow force), grain, surface noise, level and brightness. */
  x = 0.5; ctl = 0; kap = 2; rough = 0; surf = 0; ag = 1; agT = 1; vb = 0; Fnow = 0; bright = 0.5;
  // Left hand: vibrato and intonation.
  vibPh = 0; vibAge = 0; vibDel = 0; vibDip = 1; err = 0; errRes = 0; errK = 0;
  /** Restored from a saved state: the next stroke starts the player afresh, keeping the saved bow. */
  restored = false;
  mc = 0; mc2 = 0; wobV = 0; vibV = 0; driftV = 0;
  /** The left hand is updated every PITCH_STEP samples (vibrato and intonation move slowly): its last values. */
  pc = 0; vibC = 0; rC = 1; r0C = 1;
  desk = 0;
  readonly wob: OrganicModulator; readonly vibOrg: OrganicModulator; readonly drift: OrganicModulator;
  // A decision waiting for this player's onset (sections: players are not all on the same sample).
  pend = 0; wait = 0; pendW: Written | null = null;
  // Audio.
  awake = false; render = false; g = 0; gT = 0; ng = 1;
  lp = 0; lpB = 0.5; lpA = 0.5; rng = 1;
  readonly v1 = new Variation();
  constructor(sr: number) {
    this.s = Array.from({ length: NSTR }, () => new Str(sr));
    // Slow fluctuations run at a sixteenth of the sample rate (stepped every 16 samples, from the phrase start).
    this.wob = new OrganicModulator(sr / 16, { rate: 3, octaves: 3 });
    this.vibOrg = new OrganicModulator(sr / 16, { rate: 1.2, octaves: 2 });
    this.drift = new OrganicModulator(sr / 16, { rate: 0.35, octaves: 2, shared: 0.5 });
  }
  sounding(): boolean { for (const v of this.voice) if (v) return true; return false; }
}

/** What the surface shows: each player's bow (shared with the module's own frame). */
export const live = {
  players: 0,
  model: 2,
  dir: new Float64Array(MAXP),
  pos: new Float64Array(MAXP),
  bowing: new Uint8Array(MAXP),
  string: new Int8Array(MAXP),
  note: new Int16Array(MAXP),
  family: new Array<string>(MAXP).fill('cello'),
};

/** The performance report of the most recently created instance (§13.2), for tests and, with 0b, the agent. */
export const reports: { last: ReportCollector | null } = { last: null };

const BETA_MAX = 0.1;
const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const db = (x: number): number => Math.pow(10, x / 20);

export const definition: DeviceDefinition = {
  name: 'bow',
  role: 'instrument',
  color: '#C9895B',
  params,
  pages,
  noteFx,
  // The factory instruments, so PARAMS › PRESET, BROWSER and agents list what the surface shows.
  presets: PRESETS,
  surface: { w: 720, h: 300 },
  // §13.1: what an agent needs before writing a part.
  performance: {
    range: { lowest: 36, highest: 84, comfortable: [36, 72] },
    articulations: ARTICULATION_NAMES.slice(1),
    expression: ['dynamic', 'vibrato', 'vibrate', 'vibdelay', 'bowpos', 'pressure', 'speed'],
    polyphony: { physical: 2, unconstrained: true },
    model: 'model',
    models: Object.fromEntries(MODELS.map((m) => {
      const fs = m.parts.map((x) => FAMILIES[x.family]);
      const lo = Math.min(...fs.map((f) => f.lowest)); const hi = Math.max(...fs.map((f) => f.highest));
      const n = m.parts.reduce((a, x) => a + x.players, 0);
      return [m.label, { range: { lowest: lo, highest: hi, comfortable: [Math.min(...fs.map((f) => f.comfortable[0])), Math.max(...fs.map((f) => f.comfortable[1]))] as [number, number] }, polyphony: { physical: n === 1 ? 2 : n, unconstrained: true } }];
    })),
    identity: 'identity',
    articulationFx: 'art',
    performer: { modes: ['FREE', 'ASSIST', 'HUMAN'], param: 'performer', constraints: ['range', 'bowTravel', 'fingering', 'doubleStops', 'polyphony'] },
  },
  reports: true,
  create({ sampleRate: sr }) {
    const p: Record<string, number> = { ...DEFAULTS };
    const invSr = 1 / sr;
    const collector = new ReportCollector('BOW');
    reports.last = collector;
    const player = new PlayerModel(collector, 'FREE');
    const pool = Array.from({ length: MAXP }, () => new Player(sr));
    const bodies = Array.from({ length: 4 }, () => new BodyResonator(sr, 16, 30));
    const famRad = Array.from({ length: 4 }, () => new Radiator(sr, { size: 0.3, beaming: 0.2, angle: 0.3 }));
    const bodyIn = new Float64Array(4); const bodyOut = new Float64Array(4);
    const deskRad = Array.from({ length: MAXP }, () => new Radiator(sr, { size: 0.3, beaming: 0.3, angle: 0.25 }));
    const deskIn = new Float64Array(MAXP); const deskN = new Float64Array(MAXP); const deskPrev = new Float64Array(MAXP);
    const deskPart = new Int8Array(MAXP); const deskFirst = new Int8Array(4); const deskCount = new Int8Array(4);
    const deskBridge = Array.from({ length: MAXP }, () => new Biquad(sr, 'peak', 2000, 1.1, 5));
    const deskHiss = Array.from({ length: MAXP }, () => new Biquad(sr, 'bandpass', 3500, 0.8));
    const resetDesks = (): void => { for (let d = 0; d < MAXP; d++) { deskRad[d]!.reset(); deskBridge[d]!.reset(); deskHiss[d]!.reset(); deskPrev[d] = 0; deskIn[d] = 0; deskN[d] = 0; } bodyOut.fill(0); };
    const sym = new CouplingMatrix(NSTR, { bound: 0.6 });
    const symOut = new Float64Array(NSTR); const symFeed = new Float64Array(NSTR);
    const o2 = new Float64Array(2);
    const fxPending = new Map<number, Record<string, number>>();
    const v = new Variation();

    let model: Model = MODELS[2]!;
    let parts: { family: Family; players: number }[] = [];
    let ens: Ensemble[] = [];
    let P = 1; let desks = 1; let micSettle = 0;
    let solo = true; let cullLev = 3e-5;
    let players: Player[] = [];
    let mic = new MicPair(sr, 2, { size: 1.2 });
    let identity = new AcousticIdentity(42, 'bow');
    let variation = new StableVariation(identity, sr, PHRASE);
    let tier: QualityTier = 'PLAY';
    let told = '';
    let now = 0; let clock = 0;
    let lastOnset = -1e12; let phraseAt = -1e12; let vOff = 0;
    let E = 0.7; const eA = 1 - Math.exp(-1 / (0.03 * sr));
    const written: Written[] = [];
    let symOn = false;

    // ---------- the instrument ----------
    function rebuild(): void {
      model = MODELS[clamp(Math.round(p.model!), 0, MODELS.length - 1)]!;
      parts = sections(model, p.players!);
      P = Math.min(MAXP, parts.reduce((s, x) => s + x.players, 0));
      solo = P === 1; cullLev = solo ? 3e-5 : 3e-4;
      identity = new AcousticIdentity(Math.round(p.identity!), `bow:${model.label}`);
      variation = new StableVariation(identity, sr, PHRASE);
      ens = parts.map((x, k) => new Ensemble(sr, identity.member(100 + k, 0.5), { players: x.players, kinship: 0.55, timingMs: 2, tightness: 1, tuningCents: 1, driftCents: 1 }));
      players = [];
      let i = 0;
      parts.forEach((x, k) => {
        for (let j = 0; j < x.players && i < MAXP; j++, i++) {
          const pl = pool[i]!; const t = ens[k]!.players[j]!;
          pl.index = i; pl.family = x.family; pl.part = k; pl.ident = t.identity;
          live.family[i] = x.family.id;
          pl.pan = t.pan; pl.timing = t.timing; pl.tuning = t.tuning; pl.dyn = t.dynamics;
          pl.rateK = t.vibratoRate / 5.5; pl.depthK = t.vibratoDepth / 12;
          pl.invLen = 1 / (x.family.bow * (1 + t.identity.spread('bow-length', 0, 0.02)) * sr);
          pl.lp = 0;
          for (let k2 = 0; k2 < NSTR; k2++) {
            const s = pl.s[k2]!;
            s.open = x.family.strings[k2]!;
            s.openHz = midiToHz(s.open) * Math.pow(2, t.identity.spread('open-tuning', k2, 1.5) / 1200);
            s.wg.clear(); s.bow = 0; s.bowT = 0; s.note = -1; s.reopen = -1; s.plI = 0; s.plLen = 0; s.plComb = 0;
            s.fingered = false; s.base = s.from = s.to = s.openHz; s.gN = 0; s.hz = 0;
            s.grain = (t.identity.hash('rosin', k2) | 1) >>> 0;
            openString(pl, s);
          }
          resetPerformer(pl);
          pl.awake = false; pl.render = false; pl.g = 0; pl.gT = 0;
          players.push(pl);
        }
      });
      // Seats: each player a source; each family's body a source behind its players.
      // Desk partners share a seat (and a microphone source): two players per desk in sections.
      // Desks are within a family; each desk radiates through one Radiator (it is linear and the same for
      // the family, so this equals one per player).
      desks = 0;
      parts.forEach((x, k) => {
        const list = players.filter((pl) => pl.part === k);
        list.forEach((pl, j) => { pl.desk = desks + (j >> 1); });
        for (let d = 0; d < Math.ceil(list.length / 2); d++) deskRad[desks + d]!.set({ size: x.family.size, beaming: 0.3, angle: 0.25 });
        deskFirst[k] = desks; deskCount[k] = Math.ceil(list.length / 2);
        desks += Math.ceil(list.length / 2);
      });
      if (solo) { desks = 1; players[0]!.desk = 0; }
      resetDesks();
      // Solo: the player and the body are two sources. Sections: each family's body sounds from its desks.
      mic = new MicPair(sr, solo ? 2 : desks, { size: model.stage });
      seat();
      for (let k = 0; k < 4; k++) { bodies[k]!.clear(); famRad[k]!.reset(); }
      voiceBodies();
      written.length = 0;
      lastOnset = -1e12;
      updateCoupling();
      if (solo) { const pl = players[0]!; pl.render = true; pl.g = 1; pl.gT = 1; pl.ng = 1; }
      else { const R = physicalPlayers(model, P, tier); for (const pl of players) { pl.render = pl.index < R; pl.g = pl.gT = pl.render ? 1 : 0; pl.ng = 1; } }
      live.players = P; live.model = Math.round(p.model!);
    }

    function seat(): void {
      const spread = p.spread! / 100;
      if (solo) {
        mic.setSource(0, { x: 0.3, spread: 0.15 });
        mic.setSource(1, { x: 0.55, spread: 0.8 });
      } else {
        for (let d = 0; d < desks; d++) {
          let m = 0; let n = 0;
          for (const pl of players) if (pl.desk === d) { m += pl.pan; n++; }
          mic.setSource(d, { x: 0.5 + 0.46 * (m / Math.max(1, n)) * spread, spread: 0.45 });
        }
      }
      mic.setPerspective({ distance: p.distance! / 100, position: p.position! / 100, width: p.width! / 100, air: p.air! / 100 });
      // The microphones glide to a new placement (30 ms); keep them gliding while silent, so the next note
      // finds them in place whether or not anything sounded meanwhile.
      micSettle = sr;
    }

    /** Body modes per family: identity-detuned, AGE makes them ring longer, WARMTH takes the top off; QUALITY sets how many. */
    function voiceBodies(): void {
      const age = p.age! / 100; const warm = p.warmth! / 100;
      // A section's body is the blur of several instruments': fewer distinct modes.
      const n = qualityDetail(tier, solo ? { sketch: 6, play: 12, render: 16 } : { sketch: 4, play: 8, render: 16 });
      parts.forEach((x, k) => {
        const modes: BodyMode[] = x.family.body.slice(0, n).map((m, j) => {
          const t60 = m.t60 * (1 + 0.6 * age);
          // Normalised so a mode's peak is `gain` × 4 over the direct path (a one-pole's gain at resonance is 1/(1 − r)).
          const g = m.gain * (1 - (0.6 * warm * j) / 16) * 4 * (6.91 / (t60 * sr));
          return { hz: m.hz, t60, gain: g };
        });
        bodies[k]!.configure({ modes, identity: identity.member(200 + k, 0.5), detune: 0.025 * (1 + age), spread: 1.5 + 1.5 * age, diffuse: tier === 'SKETCH' || (!solo && tier !== 'RENDER') ? undefined : { ms: 4 + 6 * x.family.size, t60: 0.08 + 0.1 * age + 0.05 * x.family.size, damping: 0.25 + 0.4 * warm, level: 0.18 + 0.2 * age } });
        famRad[k]!.set({ size: x.family.size * 1.3, beaming: 0.25, angle: 0.3 });
      });
      const br = p.bridge! / 100;
      for (const pl of players) {
        const f = pl.family;
        pl.lpA = 1 - Math.exp((-TAU * Math.min(0.45 * sr, f.topHz * Math.pow(2, 1.1 * (0.5 - warm)) * (1 - 0.15 * age))) / sr);
        // The bridge and the hair noise are per desk (the partners' instruments differ by the first one's).
        if (pl.index === 0 || players[pl.index - 1]!.desk !== pl.desk) {
          deskBridge[pl.desk]!.set('peak', f.bridgeHz * Math.pow(2, 0.8 * (br - 0.5)) * (1 + pl.ident.spread('bridge', 0, 0.04)), 1.1, 2 + 7 * br);
          deskHiss[pl.desk]!.set('bandpass', 2400 + 2600 * (1 - warm), 0.7);
          deskPart[pl.desk] = pl.part;
        }
      }
    }

    function updateCoupling(): void {
      symOn = solo && tier !== 'SKETCH' && p.ring! > 0;
      const a = 0.0025 * (p.ring! / 100);
      for (let i = 0; i < NSTR; i++) for (let j = 0; j < NSTR; j++) sym.set(i, j, i === j ? 0 : a);
      // A conservative loop gain for the strings it couples (an open string's waveguide peaks below this).
      sym.setPeakGain(400);
    }

    const tension = (): number => Math.pow(2, 0.8 * (p.tension! / 50 - 1));
    /** Free decay of a string, seconds. */
    function stringT60(pl: Player, hz: number, stopped: boolean): number {
      const f = pl.family;
      const dampMap = Math.pow(2, (40 - p.damping!) / 40);
      const base = f.t60 * Math.sqrt(midiToHz(f.strings[0]!) / hz) * dampMap * (1 + 0.15 * (p.age! / 100));
      return Math.max(0.05, stopped ? base * 0.55 : base);
    }
    function t60High(t60: number): number {
      const warm = p.warmth! / 100; const age = p.age! / 100;
      // The highs die faster than the fundamental (hair, finger and bridge losses); WARMTH and AGE more so.
      return t60 * 0.4 * (1.25 - 0.5 * warm) * (1 - 0.25 * age);
    }

    /** Stop a string with the hand: it decays with a T60 of `t60` s, and opens again afterwards. */
    function damp(s: Str, t60: number): void {
      const ls = Math.pow(10, -3 / (t60 * s.base)) / Math.pow(10, -3 / (s.t60 * s.base));
      s.wg.setDamping(Math.min(1, (-0.05 + Math.sqrt(0.0025 + (1 - ls))) / 0.5));
      s.reopen = Math.round(0.15 * sr);
    }
    function openString(pl: Player, s: Str): void {
      s.fingered = false; s.base = s.from = s.to = s.openHz; s.gN = 0; s.vib = 0.1; s.harmonic = 1;
      s.t60 = stringT60(pl, s.openHz, false);
      s.wg.tune({ frequency: s.openHz, t60: s.t60, t60High: t60High(s.t60), highHz: 3000 });
      s.wg.setDamping(0);
      s.hz = s.openHz;
    }

    function resetPerformer(pl: Player): void {
      pl.voice.fill(null); pl.w = null; pl.lastString = -1; pl.lastNote = -1;
      pl.dir = 1; pl.pos = 0.06; pl.v = 0; pl.vT = 0; pl.bowing = false; pl.releasing = 0; pl.Frel = 0;
      pl.bite = 0; pl.chg = 0; pl.sp = 0; pl.spN = 0; pl.trem = 0; pl.vb = 0; pl.Fnow = 0;
      pl.strokeAt = -1e12; pl.lastBow = -1e12; pl.pend = 0; pl.wait = 0; pl.pendW = null;
      pl.err = 0; pl.errRes = 0; pl.vibAge = 0; pl.vibDip = 1; pl.explicit = false; pl.toldBow = false;
    }

    // ---------- the performer ----------

    /** The string a player takes for a note: low positions, few crossings, vibrato wants a stopped string. */
    function chooseString(pl: Player, note: number, used: number, from: number, explicit: number, art: number): number {
      const f = pl.family;
      if (explicit > 0) {
        const k = NSTR - explicit; // I is the highest string
        if (!(used & (1 << k))) {
          if (note >= f.strings[k]!) return k;
          const fix = player.resolve({ detail: `${noteName(note)} is below the ${stringName(f, k)} string asked for`, adjustment: 'played on another string', severity: 'minor', note, frame: now, suggestion: `use a lower string for ${noteName(note)}` });
          if (!fix) return k;
        }
      }
      const vibWanted = p.vibrato! > 20 && art !== A.SPICC && art !== A.STACC && art !== A.TREMOLO && art !== A.PIZZ && art !== A.HARMONIC;
      let best = -1; let bestC = Infinity;
      for (let k = 0; k < NSTR; k++) {
        if (used & (1 << k)) continue;
        const semis = note - f.strings[k]!;
        if (semis < 0) continue;
        let c = 0.12 * semis;
        if (semis > f.reach[k]!) c += 0.6 * (semis - f.reach[k]!);
        if (semis === 0) c += vibWanted ? 1.1 : -0.4;
        if (from >= 0) {
          c += 0.5 * Math.abs(k - from);
          if (k === from && pl.lastNote >= 0) c += 0.03 * Math.abs(note - pl.lastNote);
        } else if (pl.lastString >= 0) c += 0.15 * Math.abs(k - pl.lastString);
        c += 0.12 * pl.ident.bipolar('string-preference', k);
        if (c < bestC) { bestC = c; best = k; }
      }
      if (best < 0) for (let k = 0; k < NSTR; k++) if (!(used & (1 << k))) { best = k; break; }
      return best < 0 ? 0 : best;
    }

    /** Natural harmonic: the partial n of an open string that sounds this note (0: none). */
    function naturalHarmonic(f: Family, note: number, k: number): number {
      const d = note - f.strings[k]!;
      return d === 12 ? 2 : d === 19 ? 3 : d === 24 ? 4 : d === 28 ? 5 : d === 31 ? 6 : 0;
    }

    /** Place the finger: tune the string to `note` (gliding over `glide` seconds), set its contact point. */
    function finger(pl: Player, k: number, note: number, glide: number, harmonic: number): void {
      const s = pl.s[k]!;
      let hz = midiToHz(note) * Math.pow(2, pl.ident.spread('intonation', note, 1.5) / 1200);
      hz = clamp(hz, 18.5, 5000);
      s.harmonic = harmonic;
      const stopped = harmonic > 1 ? false : hz > s.openHz * 1.01;
      s.t60 = stringT60(pl, hz, stopped);
      if (s.wg.active && glide > 0) {
        s.from = s.base; s.to = hz; s.gN = Math.max(1, Math.round(glide * sr)); s.gI = 0;
      } else { s.from = s.to = s.base = hz; s.gN = 0; }
      s.fingered = true;
      s.wg.tune({ frequency: s.gN > 0 ? s.from : hz, t60: s.t60, t60High: t60High(s.t60) * (harmonic > 1 ? 0.7 : 1), highHz: 3000 });
      if (s.gN > 0) s.wg.setFrequency(s.from);
      s.hz = s.gN > 0 ? s.from : hz;
      s.wg.setDamping(0);
      s.vib = harmonic > 1 ? 0.15 : stopped ? 1 : 0.1;
      s.note = note; s.reopen = -1;
      pl.lastString = k; pl.lastNote = note;
    }

    /** The bow–bridge distance a player chooses for this note (fraction of the open string). */
    function contact(pl: Player, w: Written, art: number): number {
      const f = pl.family;
      let b = f.beta * Math.pow(2, 1.3 * (p.bowpos! / 50 - 1)) * (1 + 0.25 * (p.warmth! / 100 - 0.5));
      if (art === A.PONT) b = 0.028; else if (art === A.TASTO) b = 0.26;
      b *= 1.2 - 0.4 * pl.d;
      if (w.pos !== 0) b *= Math.pow(2, w.pos / 40);
      return clamp(b * (1 + pl.ident.spread('contact', 0, 0.06)), 0.02, 0.4);
    }

    function setContact(pl: Player, s: Str): void {
      // The bow stays a fixed distance from the bridge, so on a stopped (shorter) string it sits relatively
      // further away; players move it partly back (the 0.6). On a harmonic the node divides the string by n.
      // Beyond about 1/10 of the string the stick-slip of this model turns erratic (secondary slips line up
      // at simple ratios); further out the contact stays there and the fingerboard sound comes from the
      // force, the rounding and the level (pl.beta keeps the nominal distance for those).
      const rel = clamp(s.harmonic > 1 ? pl.beta * s.harmonic : pl.beta * Math.pow(s.base / s.openHz, 0.6), 0.02, BETA_MAX);
      s.beta = rel; s.wg.setContact(rel);
    }

    /** Dynamic level and bow speed target for this note at the current expression. */
    function dynamics(pl: Player): void {
      const d = clamp(E * pl.vlev * pl.dyn, 0, 1.25);
      pl.d = d;
      const speed = Math.pow(2, (p.speed! - 50) / 50);
      let vt = speed * (0.02 + 0.5 * Math.pow(d, 1.5));
      if (pl.art === A.HARMONIC) vt *= 1.25;
      else if (pl.art === A.TASTO) vt *= 1.15;
      else if (pl.art === A.SPICC) vt *= 1.3;
      else if (pl.art === A.TREMOLO) vt *= 1.2;
      else if (pl.art === A.MARCATO && pl.vlev > 0) vt *= 1;
      pl.vT = vt;
      const pres = Math.pow(2, 2.6 * (p.pressure! / 50 - 1));
      // A player follows the bow's distance from the bridge with the weight (lighter towards the
      // fingerboard, where the window is lower), most of the way: Schelleng's F_min ∝ 1/β².
      let F = pres * (vt / 0.25) * (0.75 + 0.5 * d) * Math.pow(pl.family.beta / Math.max(0.02, pl.beta), 1.5);
      if (pl.art === A.HARMONIC) F *= 0.45; else if (pl.art === A.TASTO) F *= 0.8; else if (pl.art === A.PONT) F *= 0.55;
      pl.F = F;
    }

    /**
     * Schelleng's window for this bow: where the force sits between F_min ∝ v/β² and F_max ∝ v/β (x = 0 at
     * the minimum, 1 at the maximum). The friction's breakaway velocity follows the force (κ, relative to
     * the bow speed): below the window the bow skates (no Helmholtz capture, the surface sound), inside it
     * the string is captured and brighter as the force rises, above it the grain turns rough.
     */
    function schelleng(pl: Player): void {
      const v = Math.max(1e-4, pl.vb);
      const F = Math.max(1e-6, pl.Fnow);
      const t = tension();
      const lnMin = Math.log(0.01 * t * v) - 2 * Math.log(pl.beta);
      const lnMax = Math.log(1.6 * t * v) - Math.log(pl.beta);
      const x = (Math.log(F) - lnMin) / Math.max(0.3, lnMax - lnMin) + 0.4 * (p.rosin! / 100 - 0.5);
      pl.x = x;
      // Inside the window the string is captured in Helmholtz motion (κ ≈ 8–24: one stick and one slip
      // per period); below it the breakaway falls, slips multiply and the bow skates (the surface
      // sound); above it the slips turn irregular (grain in the relative velocity: raucous).
      pl.kap = x < 0 ? 8 * Math.exp(5 * Math.max(-0.6, x)) : 8 * Math.pow(3, Math.min(1, x));
      pl.surf = x < 0.08 ? Math.min(1.5, 0.08 - x) : 0;
      pl.rough = x > 0.95 ? Math.min(1, (x - 0.95) * 1.6) : 0;
      // The captured string's level grows with κ in this model; a real one's barely does. Level it off,
      // and let the contact point set level as Helmholtz motion does (∝ 1/β, partly).
      pl.agT = 0.4 * Math.pow(pl.kap / 12, -0.3) * Math.pow(pl.family.beta / pl.beta, 0.3);
      // More force (and more bow) sharpens the Helmholtz corner: brighter.
      // Further from the bridge the corner rounds (soft, hollow), nearer it the highs come up (glassy).
      pl.bright = clamp((0.1 + 0.4 * x + 0.45 * pl.d) * Math.pow(pl.family.beta / pl.beta, 0.8), 0.05, 1.6);
      // The top of the sound: the family's, an octave and a half either way with the brightness.
      pl.lpB = Math.min(1, pl.lpA * Math.pow(2, 3 * (pl.bright - 0.5)));
    }

    function startVibrato(pl: Player, w: Written, legato: boolean): void {
      if (!legato) {
        pl.vibAge = 0;
        pl.vibDel = (p.vibdelay! / 1000) * (0.75 + 0.5 * v.set(hash32(w.seed, pl.index)).unit('vib-delay')) * sr;
        pl.vibPh = pl.ident.unit('vibrato-phase') + v.unit('vib-phase');
        pl.vibDip = 1;
      } else pl.vibDip = 0.3;
      // Intonation: a small error the player hears and corrects (§3.2), larger with LIFE.
      const life = p.life! / 100;
      pl.err = (1 + 3 * life) * v.set(hash32(w.seed, pl.index, 7)).normal('intonation') * (legato ? 1.2 : 0.8);
      pl.errRes = 0.25 * pl.err;
      pl.errK = 1 - Math.exp(-1 / ((0.08 + 0.1 * pl.ident.unit('ear')) * sr));
    }

    /**
     * A player starting afresh after a rest (§15.1): the left hand forgets its last position, and every
     * continuous fluctuation is reseeded from this note, so nothing before the rest leaks into it.
     */
    function fresh(pl: Player, seed: number, keepBow = false): void {
      pl.mc = 0; pl.mc2 = 0; pl.wobV = 0; pl.vibV = 0; pl.driftV = 0; pl.pc = 0;
      pl.wob.reseed(hash32(seed, pl.index, 1));
      pl.vibOrg.reseed(hash32(seed, pl.index, 2));
      pl.drift.configure({ seed: hash32(seed, pl.index, 3), rate: 0.35, octaves: 2, shared: 0.5, sharedSeed: hash32(seed, 99) });
      pl.rng = (hash32(seed, pl.index, 4) | 1) >>> 0;
      pl.lastString = -1; pl.lastNote = -1;
      pl.ag = -1;
      // The bow at rest, the hand's intonation and vibrato from nothing.
      pl.v = 0; pl.Fenv = 0; pl.bite = 0; pl.Frel = 0; pl.Fnow = 0; pl.vb = 0; pl.ctl = 0;
      pl.err = 0; pl.errRes = 0; pl.vibPh = 0; pl.vibAge = 0; pl.vibDip = 1;
      let still = true;
      for (let k = 0; k < NSTR; k++) {
        const st = pl.s[k]!;
        st.grain = (hash32(seed, pl.index, 20 + k) | 1) >>> 0;
        st.lastR = 1; st.reopen = 0;
        // Fresh only after the bow has left: a note still listed here has ended (or is a pizzicato's).
        if (pl.voice[k] && st.lev >= 1e-5) { still = false; continue; }
        pl.voice[k] = null;
        // A string ringing below −100 dB is silent to the ear but not to the stick-slip, which would
        // amplify it into a different onset: the player's hand has stilled it.
        if (st.lev < 1e-5) { st.wg.clear(); st.lev = 0; st.out = 0; } else still = false;
        st.beta = 0.1; st.wg.setContact(0.1);
        openString(pl, st);
      }
      // Nothing of this player still sounds: its filters start from rest too.
      if (still) pl.lp = 0;
      if (!keepBow) { pl.dir = 1; pl.pos = 0.04 + 0.03 * v.set(hash32(seed, pl.index)).unit('frog'); }
    }

    /** A fresh bow stroke (or a pluck) on `w` (§8.4): direction, position, attack. */
    function stroke(pl: Player, w: Written, retarget: boolean): void {
      const life = p.life! / 100;
      const at = { note: w.note, frame: now };
      // Time since the bow left the string (0 while it is still on it, releasing).
      const since = pl.bowing || pl.releasing ? 0 : (now - pl.lastBow) / sr;
      if (!retarget && !pl.bowing && !pl.releasing && (since >= RESET || pl.restored)) fresh(pl, w.seed, since < RESET);
      pl.restored = false;
      // Release the strings this player was sounding.
      let was = 0;
      for (let k = 0; k < NSTR; k++) if (pl.voice[k]) { releaseString(pl, k, false); pl.voice[k] = null; was |= 1 << k; }
      const k = chooseStringFor(pl, w, 0, -1);
      // Re-divided within a chord (the notes of a chord arrive one by one): the string it had only just
      // started is stopped by the hand within a few tens of ms, rather than left ringing open.
      if (retarget) for (let j = 0; j < NSTR; j++) if (j !== k && was & (1 << j)) damp(pl.s[j]!, 0.04);
      const art = w.art;
      pl.art = art; pl.w = w;
      v.set(hash32(w.seed, pl.index));
      const touch = p.touch! / 100;
      const vel = w.vel;
      pl.vlev = 1 - (0.35 + 0.55 * touch) * (1 - Math.pow(vel, 0.8));
      dynamics(pl);
      pl.beta = contact(pl, w, art);
      const harm = art === A.HARMONIC ? naturalHarmonic(pl.family, w.note, k) : 0;
      // The finger lands in a few milliseconds (a ringing string is not retuned in one sample: no click).
      finger(pl, k, w.note, harm > 1 ? 0 : FINGER, harm > 1 ? harm : 1);
      const s = pl.s[k]!;
      pl.voice[k] = w;
      if (art === A.PIZZ) {
        // Pizzicato: no bow; the finger plucks over the end of the fingerboard.
        pl.bowing = false; pl.releasing = 0; pl.vb = 0;
        s.wg.setContact(clamp(0.18 * Math.pow(s.base / s.openHz, 0.5), 0.05, 0.45));
        s.t60 = stringT60(pl, s.base, s.base > s.openHz * 1.01) * 1.2;
        s.wg.tune({ frequency: s.base, t60: s.t60, t60High: t60High(s.t60) * 0.6, highHz: 3000 });
        const width = 0.55 + 0.35 * (1 - vel) + 0.1 * v.bipolar('pluck');
        s.plLen = Math.max(2, Math.round(((0.08 + 1.6 * width) * (1.25 - 0.5 * vel) * sr) / 1000));
        s.plComb = Math.round(0.2 * (sr / s.base));
        s.plArea = 5 * (0.4 + 2.2 * vel * pl.vlev) * (2 / s.plLen) * Math.sqrt(s.openHz / s.base + 0.5);
        s.plI = 0;
        pl.awake = true;
        pl.strokeAt = now; pl.lastBow = now;
        startVibrato(pl, w, false);
        return;
      }
      setContact(pl, s);
      // Direction (§8.4): explicit, else a decision from the bow's state.
      const want = w.dir || Math.round(p.bowdir!);
      if (!retarget) {
        if (want === 1 || want === 2) {
          const d = want === 1 ? 1 : -1;
          pl.explicit = true;
          const left = d > 0 ? 1 - pl.pos : pl.pos;
          if (d === pl.dir && since < RESET && pl.bowing === false && left < 0.2) {
            // The same direction again with the bow nearly used up: a retake, if there is time.
            if (since >= RETAKE || player.resolve({ detail: `${d > 0 ? 'down' : 'up'}-bow with ${Math.round(left * 100)}% of the bow left and no time to retake`, adjustment: 'bow retaken', severity: 'minor', ...at, suggestion: 'leave a short rest before it, or alternate the bow' })) pl.pos = d > 0 ? 0.05 : 0.95;
          } else if (d !== pl.dir || since >= RESET) {
            if (since >= RESET) pl.pos = d > 0 ? 0.05 : 0.95;
          }
          pl.dir = d;
        } else {
          pl.explicit = false;
          if (since >= RESET) {
            // A phrase start: soft entries on an up-bow, the rest down-bow from the frog.
            if (vel < 0.3 && art !== A.MARCATO) { pl.dir = -1; pl.pos = 0.9 - 0.05 * v.unit('tip'); if (w.inferred) player.infer('soft entry taken up-bow', at); }
          } else {
            pl.dir = -pl.dir;
            const left = pl.dir > 0 ? 1 - pl.pos : pl.pos;
            if (since >= RETAKE && left < 0.35) { pl.pos = pl.dir > 0 ? 0.05 : 0.95; player.infer('bow retaken in the rest', at); }
          }
        }
      }
      pl.toldBow = false;
      // Attack: the bow already moving at contact, pressure arriving, a bite with velocity (§3.3).
      const tau = (0.14 - 0.1 * vel) * (1.3 - 0.6 * touch) * (1 + 0.15 * life * v.bipolar('attack'));
      pl.vA = 1 - Math.exp(-1 / (Math.max(0.008, tau) * sr));
      pl.v = pl.vT * (0.25 + 0.45 * vel);
      const f0 = 0.4 + 0.6 * vel;
      pl.Fenv = f0; pl.FA = 1 - Math.exp(-1 / ((0.02 + 0.05 * (1 - vel)) * sr));
      let bite = vel * vel * (0.3 + 1.2 * touch);
      if (art === A.MARCATO) bite *= 2.2; else if (art === A.STACC) bite *= 1.5; else if (art === A.LEGATO) bite *= 0.2;
      pl.bite = bite; pl.biteK = Math.exp(-1 / ((art === A.MARCATO ? 0.06 : 0.03) * sr));
      if (art === A.MARCATO) pl.vT *= 0.75;
      pl.chg = 0; pl.flipped = false;
      if (art === A.SPICC) { pl.sp = 0; pl.spN = Math.round((0.05 - 0.022 * vel) * sr); pl.pos = 0.45 + 0.1 * v.bipolar('balance'); }
      else pl.spN = 0;
      if (art === A.TREMOLO) { pl.trem = 0; pl.tremR = (12 + 3 * vel) * (1 + pl.ident.spread('tremolo', 0, 0.06)) * (1 + 0.05 * life * v.bipolar('trem')); pl.pos = 0.72; }
      pl.vb = pl.v; pl.Fnow = pl.F * pl.Fenv; schelleng(pl);
      pl.bowing = true; pl.releasing = 0;
      // A thrown bow (spiccato) lands over a few milliseconds; a placed one is on the string already.
      s.bowT = 1; s.bow = art === A.SPICC ? 0.001 : 1;
      pl.ctl = 0; pl.strokeAt = now;
      pl.awake = true;
      startVibrato(pl, w, false);
    }

    function chooseStringFor(pl: Player, w: Written, used: number, from: number): number {
      if (w.art === A.HARMONIC) {
        for (let k = NSTR - 1; k >= 0; k--) if (!(used & (1 << k)) && naturalHarmonic(pl.family, w.note, k) > 0) return k;
        if (!player.resolve({ detail: `no natural harmonic sounds ${noteName(w.note)} on the ${pl.family.id}`, adjustment: 'played arco', severity: 'minor', note: w.note, frame: now, suggestion: 'natural harmonics are the octave, twelfth, two octaves, … of an open string' })) {
          // As written: a flageolet at that pitch on the best string (an artificial harmonic, approximated).
        } else w.art = A.ARCO;
      }
      return chooseString(pl, w.note, used, from, w.str, w.art);
    }

    /** Add a note to the stroke a player has just started (a double stop, §8.5). */
    function addVoice(pl: Player, w: Written): void {
      let used = 0; for (let k = 0; k < NSTR; k++) if (pl.voice[k]) used |= 1 << k;
      if (used === 0xf) return;
      const k = chooseStringFor(pl, w, used, -1);
      finger(pl, k, w.note, FINGER, 1);
      const s = pl.s[k]!;
      pl.voice[k] = w;
      if (pl.art === A.PIZZ) {
        s.plLen = Math.max(2, Math.round(0.0012 * sr)); s.plComb = Math.round(0.2 * (sr / s.base)); s.plArea = 5 * (0.4 + 2.2 * w.vel) * (2 / s.plLen); s.plI = 0;
      } else { setContact(pl, s); s.bowT = 1; s.bow = 1; }
      pl.awake = true;
    }

    /** Slur to `w` without a new attack (§8.5): the bow carries on; the finger moves or the bow crosses. */
    function legato(pl: Player, prev: Written, w: Written): void {
      const at = { note: w.note, frame: now };
      let k0 = -1; for (let k = 0; k < NSTR; k++) if (pl.voice[k] === prev) k0 = k;
      if (k0 < 0 || !pl.bowing) { stroke(pl, w, false); return; }
      let used = 0; for (let k = 0; k < NSTR; k++) if (pl.voice[k] && k !== k0) used |= 1 << k;
      const k = chooseStringFor(pl, w, used, k0);
      pl.voice[k0] = null;
      pl.w = w;
      v.set(hash32(w.seed, pl.index));
      if (k === k0) {
        // Same string: the finger moves. A shift slides when SLIDE (or SLD) says so; not every one does.
        const shift = Math.abs(w.note - prev.note);
        const want = w.sld === 2 ? 1 : w.sld === 1 ? 0 : (p.slide! / 100) * clamp((shift - 2) / 5, 0, 1);
        const slides = want > 0 && v.unit('slide') < want * 1.2;
        const glide = slides ? (0.06 + 0.012 * shift) * (0.7 + 0.6 * (p.slide! / 100)) : 0.006;
        if (slides && w.sld === 0) player.infer(`shift of ${shift} semitones slid`, at);
        finger(pl, k, w.note, glide, 1);
        pl.voice[k] = w;
        setContact(pl, pl.s[k]!);
      } else {
        // Another string: the bow crosses (the old string rings on under the finger).
        releaseString(pl, k0, true);
        finger(pl, k, w.note, FINGER, 1);
        pl.voice[k] = w;
        const s = pl.s[k]!;
        setContact(pl, s);
        s.bowT = 1; s.bow = 0.001;
        // The hair catches the new string: the first slip, already at the bow's speed (seeds the corner).
        s.plLen = Math.max(2, Math.round(0.0006 * sr)); s.plComb = 0; s.plI = 0;
        s.plArea = 1.2 * pl.dir * pl.vb * (2 / s.plLen) * (sr / s.base) * pl.beta;
      }
      pl.art = w.art === A.LEGATO || w.art === A.AUTO ? pl.art : w.art;
      const vel = w.vel; const touch = p.touch! / 100;
      pl.vlev = 1 - (0.35 + 0.55 * touch) * (1 - Math.pow(vel, 0.8));
      dynamics(pl);
      if (pl.explicit && w.dir) { const d = w.dir === 1 ? 1 : -1; if (d !== pl.dir) startChange(pl); }
      startVibrato(pl, w, true);
      pl.awake = true;
    }

    /** The bow leaves a string (or a finger lifts): it rings on, damped by RING. */
    function releaseString(pl: Player, k: number, crossing: boolean): void {
      const s = pl.s[k]!;
      s.bowT = 0;
      if (crossing) { /* fades with the crossing */ } else s.bow = s.bow > 0 ? s.bow : 0;
      const ring = p.ring! / 100;
      const stopped = s.fingered && s.harmonic === 1 && s.base > s.openHz * 1.01;
      if (stopped) {
        const want = (0.12 + 1.4 * ring) * Math.sqrt(pl.family.t60 / 3);
        if (want < s.t60) {
          const ls = Math.pow(10, -3 / (want * s.base)) / Math.pow(10, -3 / (s.t60 * s.base));
          s.wg.setDamping((-0.05 + Math.sqrt(0.0025 + (1 - ls))) / 0.5);
        }
        s.reopen = Math.round((0.25 + 1.5 * ring) * sr);
      } else if (s.harmonic > 1) s.reopen = Math.round(0.2 * sr);
      s.note = -1;
    }

    /** End the stroke: the bow decelerates and leaves (or stops on the string, staccato). */
    function release(pl: Player, stopped: boolean): void {
      for (let k = 0; k < NSTR; k++) if (pl.voice[k]) { pl.voice[k] = null; pl.s[k]!.note = -1; }
      if (!pl.bowing) { for (let k = 0; k < NSTR; k++) if (pl.s[k]!.bowT > 0) releaseString(pl, k, false); return; }
      pl.bowing = false;
      pl.releasing = stopped ? 2 : 1;
      // The bow leaves the string at the release (its last motion is the lift).
      pl.lastBow = now;
      const life = p.life! / 100;
      const tv = stopped ? 0.012 : (0.06 + 0.06 * (1 - pl.d)) * (1 + 0.2 * life * pl.v1.set(hash32(pl.w?.seed ?? 0, pl.index, 9)).bipolar('release'));
      const tf = stopped ? 0.07 : 0.035;
      pl.relK = Math.exp(-1 / (tv * sr)); pl.relFK = Math.exp(-1 / (tf * sr));
      pl.Frel = 1;
    }

    /** An automatic (or forced) bow change: the bow slows through zero and turns (§8.4). */
    function startChange(pl: Player): void {
      const life = p.life! / 100;
      const sync = p.sync! / 100;
      pl.chgN = Math.round((0.05 + 0.025 * life * pl.v1.set(hash32(pl.w?.seed ?? 0, pl.index, Math.round(pl.pos * 1000))).bipolar('change') - 0.01 * sync) * sr);
      pl.chg = pl.chgN; pl.flipped = false;
    }

    // ---------- the written part → the players ----------

    function sounding(): Written[] {
      const out: Written[] = [];
      for (const w of written) if (w.held && !w.by) out.push(w);
      return out.sort((a, b) => b.note - a.note);
    }

    function infer(w: Written, prev: Written | null, overlap: boolean): number {
      const ioi = prev ? (now - prev.frame) / sr : Infinity;
      const leg = p.legato! / 100;
      let art: number; let why: string;
      if (overlap) { art = A.LEGATO; why = 'overlapping note slurred (legato)'; }
      else if (prev && leg >= 0.75 && ioi < 0.6 && gapSince() < 0.06) { art = A.LEGATO; why = 'connected note slurred (legato)'; }
      else if (prev && ioi < 0.14 && gapSince() > 0) { art = w.vel > 0.85 ? A.STACC : A.SPICC; why = art === A.SPICC ? 'fast separate notes played spiccato' : 'fast accented notes played staccato'; }
      else if (prev && gapSince() < 0.25) { art = A.DETACHE; why = 'separate bow per note (détaché)'; }
      else { art = A.ARCO; why = ''; }
      if (why) player.infer(why, { note: w.note, frame: now });
      return art;
    }
    let lastRelease = -1e12;
    const gapSince = (): number => (now - lastRelease) / sr;

    function onsetDelays(w: Written, list: Player[], into: Float64Array): void {
      const sync = p.sync! / 100; const life = p.life! / 100;
      const spreadMs = (2 + 18 * (1 - sync)) * (0.6 + 0.8 * life);
      let min = Infinity;
      for (const pl of list) {
        const t = pl.timing * spreadMs * 0.5 + (1 - sync) * spreadMs * 0.5 * v.set(hash32(w.seed, pl.index, 11)).normal('stroke');
        into[pl.index] = t; if (t < min) min = t;
      }
      for (const pl of list) into[pl.index] = Math.min(4 * spreadMs + 1, into[pl.index]! - min);
    }
    const delays = new Float64Array(MAXP);
    const assignBuf = new Int32Array(MAXP);
    const target: (Written | null)[] = new Array(MAXP).fill(null);

    function act(pl: Player, kind: number, w: Written | null): void {
      // A decision already waiting fires now, so decisions keep their order.
      if (pl.pend) fire(pl);
      const wait = kind === 3 ? 0 : Math.round((delays[pl.index]! / 1000) * sr);
      pl.pend = kind; pl.pendW = w; pl.wait = wait;
      pl.awake = true;
      if (wait === 0) fire(pl);
    }
    function fire(pl: Player): void {
      const kind = pl.pend; const w = pl.pendW; pl.pend = 0; pl.pendW = null; pl.wait = 0;
      if (kind === 1 && w) stroke(pl, w, false);
      else if (kind === 4 && w) stroke(pl, w, true);
      else if (kind === 2 && w && w.from) legato(pl, w.from, w);
      else if (kind === 3) release(pl, pl.art === A.STACC || (pl.w !== null && pl.art !== A.LEGATO && (now - pl.strokeAt) / sr < 0.2));
    }

    function noteOn(note: number, vel: number): void {
      const fx = fxPending.get(note); fxPending.delete(note);
      const seed = variation.onset(note, fx?.var ? fx.var : undefined);
      const newPhrase = (now - lastOnset) / sr >= PHRASE || now < lastOnset;
      if (newPhrase) phraseAt = now;
      for (let i = written.length - 1; i >= 0; i--) if (!written[i]!.held) written.splice(i, 1);
      const S = sounding();
      let latest: Written | null = null; for (const x of S) if (!latest || x.frame > latest.frame) latest = x;
      const chord = latest !== null && (now - latest.frame) / sr <= CHORD;
      const explicitArt = fx?.art ? Math.round(fx.art) : Math.round(p.artic!);
      const leg = p.legato! / 100;
      const overlap = latest !== null && !chord;
      const w: Written = {
        key: note, note, vel, seed, frame: now, art: explicitArt, dir: Math.round(fx?.dir ?? 0), str: Math.round(fx?.str ?? 0), sld: Math.round(fx?.sld ?? 0), pos: fx?.pos ?? 0,
        held: true, from: null, by: null, inferred: explicitArt === A.AUTO,
      };
      if (w.art === A.AUTO) w.art = chord && latest ? latest.art : infer(w, latest ?? prevWritten, overlap && leg > 0);
      // Overlap: the new note takes over from the latest one, slurred or re-bowed; with LEGATO at 0 (and
      // no explicit articulation) overlapping notes are added as a chord instead (divisi, double stops).
      if (overlap && latest && (w.art === A.LEGATO || leg > 0 || !w.inferred)) { w.from = latest; latest.by = w; if (w.art !== A.LEGATO) w.from = null; }
      written.push(w);
      // Range (§13.1): outside it, FREE plays as written; ASSIST and HUMAN move it by octaves.
      checkRange(w);
      lastOnset = now;
      prevWritten = w;
      if (solo) soloOn(players[0]!, w, chord);
      else sectionOn(w, chord);
    }
    let prevWritten: Written | null = null;

    function checkRange(w: Written): void {
      const fams = parts.map((x) => x.family);
      const lo = Math.min(...fams.map((f) => f.lowest)); const hi = Math.max(...fams.map((f) => f.highest));
      if (w.note < lo || w.note > hi) {
        const up = w.note < lo;
        const moved = up ? w.note + 12 * Math.ceil((lo - w.note) / 12) : w.note - 12 * Math.ceil((w.note - hi) / 12);
        const fix = player.resolve({ detail: `${noteName(w.note)} is ${up ? 'below' : 'above'} the range (${noteName(lo)}–${noteName(hi)})`, adjustment: `played as ${noteName(moved)}`, severity: 'minor', note: w.note, frame: now, suggestion: up ? 'write it an octave higher or add a lower instrument' : 'write it an octave lower' });
        if (fix) (w as { note: number }).note = moved;
      }
    }

    function soloOn(pl: Player, w: Written, chord: boolean): void {
      delays.fill(0);
      if (pl.pend) fire(pl);
      if (chord && pl.bowing && (now - pl.strokeAt) / sr <= CHORD + 1e-9 || chord && pl.art === A.PIZZ && (now - pl.strokeAt) / sr <= CHORD + 1e-9) {
        let n = 0; for (const x of pl.voice) if (x) n++;
        if (n >= NSTR) {
          // Four strings, four notes: the fifth takes the lowest note's string.
          let lowK = -1; for (let k = 0; k < NSTR; k++) if (pl.voice[k] && (lowK < 0 || pl.voice[k]!.note < pl.voice[lowK]!.note)) lowK = k;
          player.limited(`${noteName(w.note)}: more notes than strings; it replaced ${noteName(pl.voice[lowK]!.note)}`, { note: w.note, frame: now });
          releaseString(pl, lowK, false); pl.voice[lowK] = null;
        }
        addVoice(pl, w);
        n = 0; for (const x of pl.voice) if (x) n++;
        if (n === 3 && pl.art !== A.PIZZ) {
          const fix = player.resolve({ detail: `${n}-note chord sustained: a bow plays at most two strings at once`, adjustment: 'chord broken: the lower notes are released after 120 ms', severity: 'minor', note: w.note, frame: now, suggestion: 'divide the chord, or write it as a double stop' });
          if (fix) breakAt = now + Math.round(0.12 * sr);
        }
        return;
      }
      if (w.from && w.art === A.LEGATO) {
        let has = false; for (const x of pl.voice) if (x === w.from) has = true;
        if (has) { legato(pl, w.from, w); return; }
      }
      stroke(pl, w, false);
    }
    let breakAt = -1;

    function sectionOn(w: Written, chord: boolean): void {
      const S = sounding();
      // Divisi (§8.8): each family divides the notes in its range among its players, highest part first.
      target.fill(null);
      const lost: Written[] = [];
      // What each family can take: the notes in its comfortable range (a note outside every range goes to
      // the nearest family).
      const cand = parts.map((x, k) => {
        const f = x.family;
        const lo = parts.length > 1 ? f.comfortable[0] : -1; const hi = parts.length > 1 ? f.comfortable[1] : 999;
        return S.filter((n) => (n.note >= lo && n.note <= hi) || (parts.length > 1 && !parts.some((y) => n.note >= y.family.comfortable[0] && n.note <= y.family.comfortable[1]) && nearest(n.note) === k));
      });
      const keep = parts.map(() => new Set<Written>());
      const cap = parts.map((_, k) => players.filter((pl) => pl.part === k).length);
      if (parts.length > 1) {
        // Every note first: from the top down, each note goes to the highest family that can take it and
        // has a player left. Then the players left double: the bass line (cellos, basses) from the lowest
        // note up, the upper parts from the top down. Notes no one can take are reported (limited).
        for (const n of S.slice().sort((a, b) => b.note - a.note)) {
          let k0 = -1;
          for (let k = 0; k < parts.length; k++) if (cap[k]! > 0 && cand[k]!.includes(n)) { k0 = k; break; }
          if (k0 < 0) { lost.push(n); continue; }
          keep[k0]!.add(n); cap[k0]!--;
        }
        parts.forEach((x, k) => {
          const low = x.family.id === 'cello' || x.family.id === 'bass';
          const rest = cand[k]!.filter((n) => !keep[k]!.has(n)).sort((a, b) => (low ? a.note - b.note : b.note - a.note));
          for (const n of rest) { if (cap[k]! <= 0) break; keep[k]!.add(n); cap[k]!--; }
        });
      } else {
        // One family: more notes than players keeps the top notes.
        const sorted = cand[0]!.slice().sort((a, b) => b.note - a.note);
        sorted.forEach((n, i) => { if (i < cap[0]!) keep[0]!.add(n); else lost.push(n); });
      }
      parts.forEach((x, k) => {
        const list = players.filter((pl) => pl.part === k);
        const mine = cand[k]!.filter((n) => keep[k]!.has(n));
        if (mine.length === 0) return;
        ens[k]!.assign(mine.map((n) => n.note), assignBuf);
        for (const pl of list) { const i = assignBuf[pl.index - list[0]!.index]!; target[pl.index] = i >= 0 ? mine[i]! : null; }
      });
      for (const l of lost) if (l === w || l.frame === now) player.limited(`${noteName(l.note)}: more notes than players in the section`, { note: l.note, frame: now });
      const movers = players.filter((pl) => target[pl.index] !== pl.w || (pl.w && !pl.sounding() && target[pl.index]));
      onsetDelays(w, movers, delays);
      for (const pl of players) {
        const t = target[pl.index];
        const cur = pl.pend && pl.pendW ? pl.pendW : pl.w;
        const curOn = cur !== null && (pl.pend === 1 || pl.pend === 2 || pl.pend === 4 || pl.sounding());
        if (t === cur && curOn) continue;
        if (!t) { if (curOn) act(pl, 3, null); continue; }
        if (curOn && t.from === cur && t.art === A.LEGATO) act(pl, 2, t);
        else if (curOn && cur && (now - cur.frame) / sr <= CHORD + 1e-9 && chord) act(pl, 4, t);
        else act(pl, 1, t);
      }
      chooseRendered();
    }
    const nearest = (note: number): number => {
      let best = 0; let bd = Infinity;
      parts.forEach((x, k) => { const d = note < x.family.comfortable[0] ? x.family.comfortable[0] - note : note - x.family.comfortable[1]; if (d < bd) { bd = d; best = k; } });
      return best;
    };

    /** Which players are modelled physically (QUALITY, §16.2): every note keeps at least its earliest player. */
    function chooseRendered(): void {
      const want = new Uint8Array(MAXP); let n = 0;
      const notes = new Map<Written, Player[]>();
      for (const pl of players) { const t = target[pl.index] ?? pl.w; if (t && (pl.pend || pl.sounding() || pl.bowing)) { const l = notes.get(t) ?? []; l.push(pl); notes.set(t, l); } }
      // Every note sounds (up to 8, the polyphony the budget is for), whatever the tier.
      const R = Math.max(physicalPlayers(model, P, tier), Math.min(8, notes.size));
      // Held notes first, then the ones ringing out.
      const order = [...notes.entries()].sort((a, b) => Number(b[0].held) - Number(a[0].held));
      for (const [, l] of order) {
        l.sort((a, b) => delays[a.index]! - delays[b.index]! || a.index - b.index);
        if (n < R && !want[l[0]!.index]) { want[l[0]!.index] = 1; n++; }
      }
      // Then continuity: players already sounding a held note, then those ringing out.
      for (const pl of players) if (n < R && !want[pl.index] && pl.render && pl.awake && (pl.bowing || pl.pend)) { want[pl.index] = 1; n++; }
      for (const pl of players) if (n < R && !want[pl.index] && pl.render && pl.awake) { want[pl.index] = 1; n++; }
      for (const pl of players) if (n < R && !want[pl.index]) { want[pl.index] = 1; n++; }
      for (const [, l] of notes) {
        let r = 0; for (const pl of l) if (want[pl.index]) r++;
        for (const pl of l) pl.ng = r > 0 ? Math.sqrt(l.length / r) : 1;
      }
      let dropped = 0;
      for (const pl of players) {
        const on = want[pl.index] === 1;
        if (on && !pl.render) { pl.render = true; pl.g = pl.strokeAt === now || !(pl.sounding() || pl.bowing) ? 1 : 0; pl.gT = 1; }
        else if (!on && pl.render) { pl.gT = 0; if (!pl.awake) { pl.render = false; pl.g = 0; } }
        if (!on) dropped++;
      }
      const key = `${tier}:${dropped}`;
      if (dropped > 0 && told !== key) { told = key; player.limited(`${dropped} of ${P} players approximated at QUALITY ${tier}`, { frame: now }); }
    }

    function noteOff(note: number): void {
      lastRelease = now;
      for (const w of written) {
        if (w.key !== note || !w.held) continue;
        w.held = false;
        if (w.by) continue; // already left (slurred into the next note)
        // A trill: back to the note this one slurred from, if it is still held.
        const back = w.from && w.from.held ? w.from : null;
        if (back) { back.by = null; const r: Written = { ...back, frame: now, from: w, by: null, art: A.LEGATO, held: true }; back.held = false; written.push(r); w.by = r; slurAll(w, r); continue; }
        for (const pl of players) {
          if (pl.pend && pl.pendW === w) fire(pl);
          let k0 = -1; for (let k = 0; k < NSTR; k++) if (pl.voice[k] === w) k0 = k;
          if (k0 < 0) continue;
          let others = 0; for (let k = 0; k < NSTR; k++) if (pl.voice[k] && k !== k0) others++;
          if (others > 0) { releaseString(pl, k0, false); pl.voice[k0] = null; }
          else if (pl.art !== A.PIZZ && pl.art !== A.SPICC) release(pl, pl.art === A.STACC || (pl.art !== A.LEGATO && (now - pl.strokeAt) / sr < 0.2));
          else { pl.voice[k0] = null; releaseString(pl, k0, false); }
        }
      }
      if (!solo) { target.fill(null); for (const pl of players) target[pl.index] = pl.pend && pl.pendW ? pl.pendW : pl.w; chooseRendered(); }
    }
    function slurAll(from: Written, to: Written): void {
      for (const pl of players) { let has = false; for (const x of pl.voice) if (x === from) has = true; if (has) legato(pl, from, to); }
    }

    // ---------- sound ----------

    function bowTick(pl: Player, abs: number): void {
      if (pl.bowing) {
        pl.v += (pl.vT - pl.v) * pl.vA;
        let vv = pl.v;
        let chgP = 1;
        if (pl.art === A.TREMOLO) {
          pl.trem += pl.tremR * invSr;
          if (pl.trem >= 1) { pl.trem -= 1; pl.dir = -pl.dir; }
          const s = Math.sin(Math.PI * pl.trem);
          vv *= 0.2 + 0.8 * (s < 0 ? -s : s);
        } else if (pl.chg > 0) {
          const t = 1 - pl.chg / pl.chgN;
          const dip = Math.sin(Math.PI * t);
          vv *= 1 - 0.9 * dip; chgP = 1 + 0.12 * dip;
          if (!pl.flipped && t >= 0.5) { pl.dir = -pl.dir; pl.flipped = true; }
          pl.chg--;
        } else if (pl.spN === 0) {
          const left = pl.dir > 0 ? 1 - pl.pos : pl.pos;
          if (left < 0.025) {
            startChange(pl);
            const at = { note: pl.w?.note, frame: abs };
            if (pl.explicit && !pl.toldBow) { pl.toldBow = true; player.resolve({ detail: `written ${pl.dir > 0 ? 'down' : 'up'}-bow runs out of bow`, adjustment: 'bow changed', severity: 'minor', ...at, suggestion: 'a slower bow, or a bow change in the part' }); }
            else if (pl.index === 0) player.infer(`bow change at the ${pl.dir > 0 ? 'tip' : 'frog'}`, at);
          }
        }
        const life = p.life! / 100;
        if ((pl.mc++ & 15) === 0) pl.wobV = pl.wob.next();
        vv *= 1 + (0.015 + 0.06 * life) * pl.wobV;
        if (pl.art !== A.TREMOLO) { pl.pos += pl.dir * vv * pl.invLen; pl.pos = pl.pos < 0 ? 0 : pl.pos > 1 ? 1 : pl.pos; }
        pl.Fenv += (1 - pl.Fenv) * pl.FA;
        pl.bite *= pl.biteK;
        let F = pl.F * pl.Fenv * (1 + pl.bite) * chgP;
        if (pl.spN > 0) {
          if (pl.sp < pl.spN) { F *= Math.sin((Math.PI * (pl.sp + 0.5)) / pl.spN); pl.sp++; }
          else {
            // The bow bounces off: it lifts within a few milliseconds and the string rings on.
            pl.bowing = false; pl.releasing = 1; pl.lastBow = abs;
            pl.relK = pl.relFK = Math.exp(-1 / (0.003 * sr)); pl.Frel = 1;
            for (const s of pl.s) if (s.bowT > 0) s.bowT = 0;
            return;
          }
        }
        pl.vb = vv; pl.Fnow = F;
      } else if (pl.releasing) {
        pl.v *= pl.relK; pl.Frel *= pl.relFK;
        pl.vb = pl.v; pl.Fnow = pl.F * pl.Frel;
        if (pl.v < 2e-4 && pl.Frel < 0.02) {
          pl.releasing = 0; pl.vb = 0;
          for (let k = 0; k < NSTR; k++) { const s = pl.s[k]!; if (s.bowT > 0 || s.bow > 0) { s.bow = 0; releaseString(pl, k, false); } }
        }
      } else pl.vb = 0;
      if (pl.vb > 0 && (pl.ctl++ & 31) === 0 && pl.render) schelleng(pl);
    }

    const cross = 1 - Math.exp(-1 / (0.012 * sr));
    const tiltC = Math.exp(-TAU * 700 / sr); const tiltG = 1 / (1 - tiltC) * 0.25;
    const levK = Math.exp(-1 / (0.05 * sr));
    // The left hand moves slowly: it is computed every PITCH_STEP samples (the string's tuning follows it then).
    const PITCH_STEP = 4;
    const dipStep = 1 - Math.pow(1 - 0.0004, PITCH_STEP);
    const pitchRatio = (pl: Player): number => {
      const life = p.life! / 100;
      // Vibrato (§8.6): delayed, growing with expression, rate and depth wavering, slightly asymmetric.
      if ((pl.mc2++ & 3) === 0) { pl.vibV = pl.vibOrg.next(); pl.driftV = pl.drift.next(); }
      const wob = pl.vibV;
      const expr = clamp(pl.d, 0, 1);
      const rate = p.vibrate! * pl.rateK * (pl.family.vibRate / 5.6) * (1 + 0.07 * (expr - 0.5)) * (1 + (0.02 + 0.05 * life) * wob);
      pl.vibPh += rate * PITCH_STEP * invSr; if (pl.vibPh >= 1) pl.vibPh -= 1;
      const age = pl.vibAge; pl.vibAge += PITCH_STEP;
      const on = age < pl.vibDel ? 0.08 : smooth((age - pl.vibDel) / (0.45 * sr));
      pl.vibDip += (1 - pl.vibDip) * dipStep;
      const depth = (p.vibrato! / 100) * pl.family.vibCents * pl.depthK * on * pl.vibDip * (0.45 + 0.55 * expr) * (1 + (0.1 + 0.2 * life) * wob);
      const ph = TAU * pl.vibPh;
      const vib = Math.sin(ph + 0.28 * Math.sin(ph)) - 0.12;
      pl.err += (pl.errRes - pl.err) * (1 - Math.pow(1 - pl.errK, PITCH_STEP));
      const tune = p.tuning! / 100;
      return (pl.tuning * 6 * tune + pl.driftV * (0.5 + 3 * tune) + pl.err) * LN2C + depth * vib * LN2C;
    };

    function playerSample(pl: Player, abs: number): number {
      const step = pl.pc++ % PITCH_STEP === 0;
      if (step) { pl.vibC = pitchRatio(pl); pl.rC = Math.exp(pl.vibC); pl.r0C = Math.exp((pl.tuning * 6 * (p.tuning! / 100)) * LN2C); }
      const vibC = pl.vibC; const r = pl.rC; const r0 = pl.r0C;
      const vbs = pl.dir * pl.vb;
      const vbr = 1 / (Math.max(1e-4, pl.vb) * pl.kap);
      const grainAmt = (0.012 + 0.03 * (p.rosin! / 100) + pl.rough) * pl.vb;
      const surfAmt = pl.surf * 0.25 * pl.vb;
      let y = 0;
      if (symOn) sym.apply(symOut, symFeed);
      for (let k = 0; k < NSTR; k++) {
        const s = pl.s[k]!;
        const fb = symOn ? symFeed[k]! : 0;
        if (!s.on && fb === 0) { symOut[k] = 0; continue; }
        if (s.bow !== s.bowT) { s.bow += (s.bowT - s.bow) * cross; if (Math.abs(s.bow - s.bowT) < 1e-4) s.bow = s.bowT; }
        if (s.gN > 0) {
          s.gI++;
          const t = smooth(s.gI / s.gN);
          s.base = s.from * Math.pow(s.to / s.from, t);
          if (s.gI >= s.gN) s.gN = 0;
        }
        if (s.reopen > 0 && --s.reopen === 0) { s.reopen = -1; openString(pl, s); }
        if (step && s.fingered && s.note >= 0) s.lastR = s.vib >= 1 ? r : Math.exp(vibC * s.vib);
        const want = s.base * (s.fingered ? s.lastR : r0);
        if (want !== s.hz) { s.wg.setFrequency(want); s.hz = want; }
        let inj = 0;
        if (s.bow > 0 && pl.vb > 0) {
          // Stick-slip (after Smith and Cook's bow table, with the breakaway scaled by the bow force): the
          // injection is always a fraction (≤ 0.98) of the relative velocity, so it can never run away.
          let g = s.grain; g ^= g << 13; g >>>= 0; g ^= g >>> 17; g ^= g << 5; g >>>= 0; s.grain = g;
          const n = g / 2147483648 - 1;
          const dv = vbs - s.wg.contactVelocity() + n * grainAmt;
          const a = (dv < 0 ? -dv : dv) * vbr + 0.75;
          const a2 = a * a; let t = 1 / (a2 * a2); t = t < 0.01 ? 0.01 : t > 0.98 ? 0.98 : t;
          inj = dv * t * s.bow + n * surfAmt * s.bow;
        }
        const e = s.plI < s.plLen + s.plComb ? s.pluck() : 0;
        const o = s.wg.process(inj + e + fb) + 0.05 * inj + 0.2 * e;
        symOut[k] = s.wg.out;
        s.out = o;
        const ao = o < 0 ? -o : o; s.lev = ao > s.lev ? ao : s.lev * levK;
        y += o;
        // A string left ringing on its own (unbowed, unplucked) stops being computed once it is inaudible
        // under the rest (about −70 dB in a section, −90 dB solo, where it may still answer the others).
        if (s.bowT === 0 && s.bow === 0 && s.lev < cullLev && s.plI >= s.plLen + s.plComb && fb === 0) s.wg.clear();
      }
      void abs;
      return y;
    }

    function setTier(): void {
      const t = qualityTier(p.quality!);
      if (t === tier) return;
      tier = t;
      voiceBodies(); updateCoupling();
      if (!solo) { target.fill(null); for (const pl of players) target[pl.index] = pl.w; chooseRendered(); }
    }

    function render(out: Float32Array, off: number, frames: number, frame0: number): void {
      const kFlat = 1 - 0.55 * (p.body! / 100); const kBody = 0.25 + 1.6 * (p.body! / 100);
      const dist = p.distance! / 100;
      const master = db(p.volume!) * 0.9 / (solo ? 1 : Math.sqrt(P) / 1.35);
      const gA = 1 - Math.exp(-1 / (0.02 * sr));
      const agA = 1 - Math.exp(-1 / (0.05 * sr));
      let any = false;
      for (const pl of players) if (pl.awake) { any = true; break; }
      for (let k = 0; k < parts.length; k++) if (bodies[k]!.modes.ringing) any = true;
      const Et = p.dynamic! / 100;
      for (let i = 0; i < frames; i++) {
        const abs = frame0 + i;
        E += (Et - E) * eA;
        if (breakAt >= 0 && abs >= breakAt) { breakAt = -1; brokenChord(); }
        if (micSettle > 0) micSettle--;
        if (!any) { if (micSettle > 0) mic.process(o2); continue; }
        bodyIn.fill(0);
        let awake = false;
        for (let j = 0; j < players.length; j++) {
          const pl = players[j]!;
          if (!pl.awake) continue;
          now = abs;
          if (pl.wait > 0 && --pl.wait === 0) fire(pl);
          if (pl.bowing && pl.render) dynamicsLive(pl);
          bowTick(pl, abs);
          let y = 0;
          if (pl.ag < 0) pl.ag = pl.agT; else pl.ag += (pl.agT - pl.ag) * agA;
          if (pl.render || pl.g > 0) {
            y = playerSample(pl, abs);
            pl.g += (pl.gT - pl.g) * gA;
            if (pl.gT === 0 && pl.g < 1e-4) { pl.g = 0; pl.render = false; for (const s of pl.s) s.wg.clear(); pl.lp = 0; }
          } else {
            // Not modelled at this QUALITY: the player follows the music (bow, decisions) but makes no sound.
            for (const s of pl.s) s.plI = s.plLen + s.plComb;
            if (!pl.bowing && !pl.releasing && pl.wait === 0 && pl.pend === 0) pl.awake = false;
            else awake = true;
            continue;
          }
          // The player's own brightness (the corner of the Helmholtz wave); the radiation tilt and the bridge
          // are linear and shared by the desk, so they follow in the desk's chain.
          pl.lp += (y * pl.ag - pl.lp) * pl.lpB;
          deskIn[pl.desk] = deskIn[pl.desk]! + pl.lp * pl.ng * pl.g * pl.family.level;
          // Bow noise: rosin and hair on the string, more when the bow skates (surface sound).
          if (pl.vb > 0) {
            pl.rng ^= pl.rng << 13; pl.rng >>>= 0; pl.rng ^= pl.rng >>> 17; pl.rng ^= pl.rng << 5; pl.rng >>>= 0;
            const n = pl.rng / 2147483648 - 1;
            const lvl = pl.vb * (0.0015 + 0.004 * (p.rosin! / 100) + 0.01 * pl.surf) * (1 - 0.6 * dist) * pl.g;
            deskN[pl.desk] = deskN[pl.desk]! + n * lvl * pl.family.level;
          }
          const quiet = !pl.bowing && !pl.releasing && pl.wait === 0 && pl.pend === 0;
          if (quiet) {
            let on = false; for (const s of pl.s) if (s.on) { on = true; break; }
            if (!on && (!symOn || symQuiet())) { pl.awake = false; pl.lp = 0; }
          }
          if (pl.awake) awake = true;
        }
        // Each desk: the body radiates the bridge force with an efficiency rising with frequency (a
        // first-order tilt, +6 dB/octave above ~700 Hz), then the bridge's own resonance (the hill).
        for (let d = 0; d < desks; d++) {
          const yt = deskIn[d]!; const tilted = yt - tiltC * deskPrev[d]!; deskPrev[d] = yt;
          const x = deskBridge[d]!.process(tilted * tiltG) + deskHiss[d]!.process(deskN[d]!);
          // In sections each family's body (from the previous sample) radiates through its desks.
          mic.input(d, deskRad[d]!.process(x * kFlat + bodyOut[deskPart[d]!]!));
          bodyIn[deskPart[d]!] = bodyIn[deskPart[d]!]! + x;
          deskIn[d] = 0; deskN[d] = 0;
        }
        let ringing = false;
        for (let k = 0; k < parts.length; k++) {
          const b = bodies[k]!.process(bodyIn[k]!);
          if (solo) mic.input(1, famRad[k]!.process(b * kBody));
          else bodyOut[k] = (b * kBody) / deskCount[k]!;
          if (bodies[k]!.modes.ringing) ringing = true;
        }
        mic.process(o2);
        const j = (off + i) * 2;
        out[j] = softclip(o2[0]! * master);
        out[j + 1] = softclip(o2[1]! * master);
        if (!awake && !ringing) { tail--; if (tail <= 0) { any = false; resetDesks(); } } else tail = Math.round(0.25 * sr);
      }
      clock = frame0 + frames;
      for (const pl of players) {
        live.dir[pl.index] = pl.dir; live.pos[pl.index] = pl.pos; live.bowing[pl.index] = pl.bowing ? 1 : 0;
        let k0 = -1; for (let k = 0; k < NSTR; k++) if (pl.voice[k]) k0 = k;
        live.string[pl.index] = k0; live.note[pl.index] = k0 >= 0 ? pl.voice[k0]!.note : -1;
      }
    }
    let tail = 0;
    const symQuiet = (): boolean => { for (const s of players[0]!.s) if (s.wg.active) return false; return true; };

    /** Expression moves the bow while it plays (§6.3): DYNAMIC changes speed, weight and contact, not gain. */
    function dynamicsLive(pl: Player): void {
      if ((pl.ctl & 31) !== 0) return;
      const keep = pl.vT;
      dynamics(pl);
      if (pl.art === A.MARCATO) pl.vT = Math.min(pl.vT, keep);
      const b = contact(pl, pl.w ?? ({ pos: 0 } as Written), pl.art);
      const step = 0.0015;
      const nb = pl.beta + clamp(b - pl.beta, -step, step);
      if (Math.abs(nb - pl.beta) > 1e-6) { pl.beta = nb; for (let k = 0; k < NSTR; k++) if (pl.voice[k] && pl.s[k]!.bow > 0) setContact(pl, pl.s[k]!); }
    }

    function brokenChord(): void {
      const pl = players[0]!;
      const ks: number[] = []; for (let k = 0; k < NSTR; k++) if (pl.voice[k]) ks.push(k);
      ks.sort((a, b) => pl.voice[a]!.note - pl.voice[b]!.note);
      while (ks.length > 2) { const k = ks.shift()!; releaseString(pl, k, false); pl.voice[k] = null; }
    }

    rebuild();

    const REBUILD = new Set(['model', 'players', 'identity']);
    const BODY = new Set(['age', 'warmth', 'bridge']);
    const proc: DeviceProcessor = {
      reports: collector,
      at(frame) { now = frame; variation.at(frame + vOff); },
      noteFx(note, id, value) {
        const m = fxPending.get(note) ?? {};
        m[id] = value; fxPending.set(note, m);
      },
      noteOn(note, vel) {
        if (!(vel > 0)) { proc.noteOff!(note); return; }
        noteOn(note, clamp(vel, 0, 1));
      },
      noteOff(note) { noteOff(note); },
      panic() {
        for (const pl of players) { resetPerformer(pl); for (const s of pl.s) { s.wg.clear(); s.bow = 0; s.bowT = 0; s.plI = 0; s.plLen = 0; s.plComb = 0; s.note = -1; } pl.awake = false; pl.lp = 0; pl.g = pl.render ? 1 : 0; }
        resetDesks();
        for (const b of bodies) b.clear();
        for (const r of famRad) r.reset();
        mic.clear(); written.length = 0; fxPending.clear(); variation.reset(); lastOnset = -1e12; breakAt = -1; tail = 0;
      },
      param(id, x) {
        const spec = params.find((s) => s.id === id);
        if (!spec || !Number.isFinite(x)) return;
        const val = clamp(x, spec.min, spec.max);
        if (p[id] === val) return;
        p[id] = val;
        if (REBUILD.has(id)) rebuild();
        else if (id === 'quality') setTier();
        else if (BODY.has(id)) voiceBodies();
        else if (id === 'ring') updateCoupling();
        else if (id === 'performer') player.mode = performerMode(val);
        else if (id === 'dynamic') { let busy = false; for (const pl of players) if (pl.awake) busy = true; if (!busy) E = val / 100; }
        else if (id === 'spread' || id === 'distance' || id === 'position' || id === 'width' || id === 'air') seat();
        else if (id === 'damping') for (const pl of players) for (const s of pl.s) if (!s.fingered) openString(pl, s);
      },
      render(out, off, frames, ctx) { render(out, off, frames, ctx.frame); },
      getState: () => ({
        v: 1, identity: identity.seed, model: model.label, players: P,
        // Where the phrase stands (§15.2): frames since it began and since its last onset.
        phrase: lastOnset > -1e11 ? [Math.min(1e9, clock - phraseAt), Math.min(1e9, clock - lastOnset)] : null,
        bows: players.map((pl) => ({ dir: pl.dir, pos: Math.round(pl.pos * 1e6) / 1e6, since: Math.min(1e9, Math.max(0, clock - pl.lastBow)) })),
      }),
      setState(state) {
        const s = state as { model?: string; players?: number; phrase?: [number, number] | null; bows?: { dir?: number; pos?: number; since?: number }[] } | null;
        if (!s || s.model !== model.label || s.players !== P || !Array.isArray(s.bows)) return;
        if (Array.isArray(s.phrase) && s.phrase.every((x) => typeof x === 'number' && Number.isFinite(x))) {
          // Replay the phrase into the stable variation: its start, then its last onset.
          phraseAt = clock - s.phrase[0]; lastOnset = clock - s.phrase[1];
          // (The variation counts frames from 0: a phrase that began before this instance's clock is shifted.)
          vOff = Math.max(0, 1 - phraseAt);
          variation.reset(); variation.at(phraseAt + vOff); variation.position(); variation.at(lastOnset + vOff); variation.position(); variation.at(now + vOff);
        }
        // A loaded project: notes that have ended are forgotten, and each player starts afresh at its next
        // stroke from the saved bow (so a restored instance plays on exactly like the saved one).
        for (let i = written.length - 1; i >= 0; i--) if (!written[i]!.held) written.splice(i, 1);
        s.bows.forEach((b, i) => {
          const pl = players[i]; if (!pl || pl.bowing) return;
          pl.restored = true;
          if (b.dir === 1 || b.dir === -1) pl.dir = b.dir;
          if (typeof b.pos === 'number' && Number.isFinite(b.pos)) pl.pos = clamp(b.pos, 0, 1);
          if (typeof b.since === 'number' && Number.isFinite(b.since)) pl.lastBow = clock - b.since;
        });
      },
    };
    return proc;
  },
};

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export const noteName = (n: number): string => `${NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
const stringName = (f: Family, k: number): string => noteName(f.strings[k]!).replace(/-?\d+$/, '');
