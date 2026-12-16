import {
  AcousticIdentity, BodyResonator, Ensemble, FractionalDelay, MechanicalNoise, MicPair, PlayerModel, ReportCollector, StableVariation, Variation,
  performerMode, qualityTier, type DeviceDefinition, type DeviceProcessor, type PerformanceShape, type PerformanceSpec, type QualityTier,
} from '@wubl/device';
import { finger } from './fingering.ts';
import { INSTRUMENTS, MODELS, MUTES, type Instrument, type Model } from './models.ts';
import { ARTIC_OPTIONS, DEFAULTS, SPEC, noteFx, pages, params } from './params.ts';
import { ONSETS, OPEN_BELL, Player, type BellLoad, type Onset, type Style } from './player.ts';

/**
 * brass: physically modelled brass instruments and sections (LI-001 chapter 12).
 *
 * Each player is a pair of lips coupled both ways to a bore (`physics.ts`), blown by a `BreathPerformer`
 * and tongued, slurred, valved or slid from note to note (`player.ts`), with a mute or a hand in the
 * bell. A section is an `Ensemble` of such players, each with its own instrument, lips, breath, timing
 * and intonation, dividing the written notes by part (horns: 1st and 3rd high, 2nd and 4th low),
 * breathing in turn, heard through a `MicPair` with the bell's radiation and the wall behind it.
 *
 * What the written part cannot get from the configured players (more notes than players, notes out of
 * range, sustains longer than a breath) is played as written and reported, or adjusted by the performer
 * when its mode allows (`PlayerModel`), never silently.
 */

const MAXV = 8;
/** Ensemble (drift) rate divider. */
const ENS = 16;
/** The output stage: transparent below about 1, a smooth ceiling at 3.5 (a full section at fff with VOLUME up). */
const safe = (x: number): number => { const a = x < 0 ? -x : x; return a < 1 ? x : (x < 0 ? -1 : 1) * (1 + 2.5 * Math.tanh((a - 1) / 2.5)); };
const CTL = 256;
const db = (x: number): number => Math.pow(10, x / 20);
const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
export const noteName = (n: number): string => `${NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;

/** Mutes at full depth (§12.8): what each does to the bell's load and to what leaves it. */
const MUTE_LOADS: Readonly<Record<(typeof MUTES)[number], BellLoad>> = {
  OPEN: OPEN_BELL,
  // Metal cone, corks: a small opening that blocks the lows, reflects more, rings near 1.8 kHz.
  STRAIGHT: { cutoff: 1.35, reflect: 0.008, flare: 0.15, resistance: 1.1, hp: 900, peakHz: 1800, peakDb: 6, peakQ: 1.5, lp: 9000, gain: db(-10) },
  // A cup over the cone: a second cavity, dark and covered.
  CUP: { cutoff: 0.85, reflect: 0.004, flare: 0.1, resistance: 1.06, hp: 250, peakHz: 700, peakDb: 5, peakQ: 1.2, lp: 2200, gain: db(-9) },
  // Sealed in the bell, the sound only through its tube: a strong, buzzing resonance, almost no lows.
  HARMON: { cutoff: 1.5, reflect: 0.012, flare: 0.25, resistance: 1.15, hp: 1100, peakHz: 2100, peakDb: 12, peakQ: 2.4, lp: 6500, gain: db(-10) },
  // Absorbing foam: high resistance, almost nothing radiated.
  PRACTICE: { cutoff: 1.2, reflect: -0.02, flare: 0, resistance: 1.35, hp: 300, peakHz: 600, peakDb: 3, peakQ: 1, lp: 1200, gain: db(-26) },
};

function blendLoad(m: BellLoad, d: number): BellLoad {
  if (d <= 0 || m === OPEN_BELL) return OPEN_BELL;
  const L = (a: number, b: number) => a + (b - a) * d;
  return {
    cutoff: L(1, m.cutoff), reflect: L(0, m.reflect), flare: L(0, m.flare), resistance: L(1, m.resistance),
    hp: m.hp * d, peakHz: m.peakHz, peakDb: m.peakDb * d, peakQ: m.peakQ, lp: m.lp > 0 ? Math.min(20000, m.lp / Math.max(0.05, d)) : 0, gain: Math.pow(m.gain, d),
  };
}

/** What a model can play (protocol 0.5 `hello.performance`): the union of its seats' ranges. */
function shapeOf(m: Model): PerformanceShape {
  const insts = m.seats.map((s) => INSTRUMENTS[s]!);
  const lo = Math.min(...insts.map((i) => i.range[0])); const hi = Math.max(...insts.map((i) => i.range[1]));
  const cl = Math.min(...insts.map((i) => i.range[2])); const ch = Math.max(...insts.map((i) => i.range[3]));
  return { range: { lowest: lo, highest: hi, comfortable: [cl, ch] }, polyphony: { physical: m.seats.length, unconstrained: true } };
}

export const performance: PerformanceSpec = {
  ...shapeOf(MODELS[0]!),
  articulations: [...ONSETS],
  expression: ['dynamic', 'art', 'dyn', 'tun', 'var', 'vibrato', 'vibrate', 'tension', 'pressure', 'hand', 'mute', 'depth', 'slide', 'slur'],
  model: 'model',
  models: Object.fromEntries(MODELS.map((m) => [m.name, shapeOf(m)])),
  identity: 'identity',
  articulationFx: 'art',
  performer: { modes: ['FREE', 'ASSIST', 'HUMAN'], param: 'performer', constraints: ['range', 'breath', 'polyphony'] },
};

/** A written note as the device holds it. */
interface Held {
  note: number; vel: number; frame: number; seed: number;
  art: number; dyn: number; tun: number;
  /** Taken over by a later overlapping note (a slur): its note-off no longer stops anyone. */
  gone: boolean;
  /** The note it slurs from (legato takeover), −1 if none. */
  from: number;
}

interface Fx { art: number; dyn: number; tun: number; v: number }

/** The last-created instance (tests read the players' state). */
export const live: { players: readonly Player[]; seats: () => number } = { players: [], seats: () => 0 };

export const definition: DeviceDefinition = {
  name: 'brass',
  role: 'instrument',
  color: '#C8A040',
  params,
  pages,
  noteFx,
  performance,
  reports: true,
  create({ sampleRate: sr }) {
    const p: Record<string, number> = { ...DEFAULTS };
    let model: Model = MODELS[0]!;
    let identity = new AcousticIdentity(p.identity!, `brass:${model.name}`);
    let variation = new StableVariation(identity, sr);
    const vary = new Variation();
    const player = new PlayerModel(new ReportCollector('BRASS', 512));
    let tier: QualityTier = 'PLAY';
    /** Seated players (the section) and how many; the rest of the 8 are extra players for overflow. */
    let P = 1;
    let seatInst: Instrument[] = [];
    let section: Ensemble; let extras: Ensemble;
    const style: Style = {
      pressure: 1, tension: 0, lipQ: 1, compliance: 1, aperture: 1, stable: 0.7, life: 0.4,
      cutoff: 1, reflect: 0, flare: 0, cylinder: 0, slide: 0, tongue: 0.5, slurMs: 45, actionScale: 1,
      vibDepth: 0, vibRate: 5.2, vibDelay: 0.4, effort: 1, recover: 1, load: OPEN_BELL, handParam: 50,
      air: 0.2, age: 0.2, os: 2, steep: 1,
    };
    const players: Player[] = [];
    const extraInst = (): Instrument => seatInst[0]!;
    const eff = (id: string): number => {
      const s = SPEC[id]!; const d = DEFAULTS[id]!;
      return clamp(p[id]! + ((model.values[id] ?? d) - d), s.min, s.max);
    };
    // Microphone sources: each section player's bell, up to three shared positions for extra players,
    // then the mouthpiece (with the valve and slide mechanics) and the room behind (wall and body).
    let NB = 0; let mic = new MicPair(sr, 2, { size: 1.5 });
    const srcOf = new Int32Array(MAXV);
    let SRC_MOUTH = 0; let SRC_WALL = 1;
    const body = new BodyResonator(sr, 6, 30);
    const mech = new MechanicalNoise(sr, 6);
    const wall = new FractionalDelay(Math.ceil(0.04 * sr));
    let wallLp = 0; let wallMs = 9; let wallGain = 0.3; let direct = 1;
    const o2 = new Float64Array(2);
    let outGain = 1;
    let ens = ENS - 1;
    let dirtyModel = true; let dirtyStyle = true; let dirtyEns = true; let dirtyMic = true;
    let frame = 0; let now = 0; let ctl = 0;
    const held: Held[] = [];
    let batch: Held[] = []; let batchFrame = -1;
    const fx = new Map<number, Fx>();
    /** Per player: the base dynamic of its note (velocity, fx), and its part's note frame. */
    const base = new Float64Array(MAXV);
    const delays = new Float64Array(MAXV);
    const into = new Int32Array(MAXV);
    const breathTold = new Int32Array(MAXV).fill(-1);
    const breathPoint = new Float64Array(MAXV);
    let fold = new Int32Array(MAXV);

    const mode = () => performerMode(p.performer!);
    const tuneHz = (n: number, cents = 0) => p.tune! * Math.pow(2, (n - 69) / 12 + cents / 1200);
    const name = (i: number) => (i < P ? `${players[i]!.inst.name}${P > 1 ? ` ${i + 1}` : ''}` : `extra ${players[i]!.inst.name} ${i - P + 1}`);

    function buildModel(): void {
      const pick = Math.round(p.players!);
      const count = pick > 0 ? Math.min(MAXV, pick) : model.seats.length;
      P = count;
      seatInst = Array.from({ length: P }, (_, i) => INSTRUMENTS[model.seats[i % model.seats.length]!]!);
      dirtyEns = true; dirtyMic = true; dirtyStyle = true;
    }

    function buildEnsemble(): void {
      identity = new AcousticIdentity(p.identity!, `brass:${model.name}`);
      variation = new StableVariation(identity, sr);
      const sync = eff('sync') / 100; const spread = eff('spread') / 100;
      const opts = {
        kinship: 0.75 - 0.35 * spread, timingMs: 4 + 26 * (1 - sync), tightness: 0.3 + 0.6 * sync,
        tuningCents: 6 * (eff('tuning') / 100), driftCents: 1 + 4 * (eff('tuning') / 100), vibrato: { rate: 5.2, depth: 0, spread: 0.15 },
      };
      const homo = model.seats.every((s) => s === model.seats[0]);
      section = new Ensemble(sr / ENS, identity, { players: P, ...opts, ...(homo && model.order && model.order.length === P ? { order: model.order } : P === 4 && homo ? { order: [0, 2, 1, 3] } : {}) });
      extras = new Ensemble(sr / ENS, identity.with(p.identity! + 7919), { players: Math.max(1, MAXV - P), ...opts });
      for (let i = 0; i < MAXV; i++) {
        const inst = i < P ? seatInst[i]! : extraInst();
        const id = i < P ? section.players[i]!.identity : extras.players[i - P]!.identity;
        if (players[i]) players[i]!.rebuild(inst, id, style); else players.push(new Player(sr, inst, id, style));
        breathPoint[i] = 0.1 + 0.14 * id.unit('breath-point');
      }
      live.players = players; live.seats = () => P;
      dirtyMic = true; dirtyStyle = true;
    }

    function buildStyle(): void {
      const w = eff('warmth') / 100;
      const ap = eff('aperture') / 100;
      const age = eff('age') / 100; const life = eff('life') / 100;
      const muteIdx = Math.round(p.mute!) > 0 ? Math.round(p.mute!) - 1 : (model.values.mute ?? 0);
      style.pressure = Math.pow(2, (eff('pressure') / 100) * 0.6);
      style.tension = eff('tension') / 100;
      style.compliance = Math.pow(2, (w - 0.5) * 0.5);
      style.aperture = Math.pow(2, ap * 0.8);
      style.stable = clamp(eff('stable') / 100 - 0.25 * age, 0, 1);
      style.life = life;
      style.cutoff = Math.pow(2, (0.5 - w) * 1.1 + (eff('flare') / 100) * 0.45);
      style.reflect = (-eff('loss') / 100) * 0.018;
      style.flare = (eff('flare') / 100) * 0.25;
      style.cylinder = (eff('profile') / 100) * 0.5;
      style.slide = -0.5 * eff('length');
      style.tongue = eff('tongue') / 100;
      style.slurMs = eff('slur');
      style.actionScale = 100 / eff('slide');
      style.vibDepth = eff('vibrato') * 0.4 * (0.6 + 0.8 * life);
      style.vibRate = eff('vibrate'); style.vibDelay = eff('vibdel') / 1000;
      style.effort = (eff('effort') / 100) * 2; style.recover = eff('recover') / 50;
      style.load = blendLoad(MUTE_LOADS[MUTES[clamp(Math.round(muteIdx), 0, MUTES.length - 1)]!], eff('depth') / 100);
      style.handParam = eff('hand');
      style.air = clamp(0.12 + 0.45 * Math.max(0, ap) + 0.3 * age + 0.1 * (1 - eff('stable') / 100), 0, 1);
      style.age = age;
      style.os = tier === 'SKETCH' ? 1 : 2;
      style.steep = 1.1 - 0.6 * w;
      for (const pl of players) { pl.configure(style); pl.lungs(eff('reserve') / 100, eff('inhale') / 100); }
      outGain = 0.4 * db(p.volume!);
      for (let i = 0; i < players.length; i++) players[i]!.gain = db(players[i]!.inst.level) * (fold[i] || 1);
      // The wall behind the players (§12.10 capture): a bell pointing away is heard mostly through it.
      const axis = eff('axis') / 100;
      direct = 1 - 0.6 * axis * axis;
      wallGain = 0.15 + 0.75 * axis;
      wallMs = 5 + 8 * (eff('distance') / 100);
      const bodyAmt = eff('body') / 100;
      body.configure({ identity, modes: [{ hz: 430, t60: 0.5, gain: 0.5 }, { hz: 1180, t60: 0.4, gain: 0.35 }, { hz: 2240, t60: 0.3, gain: 0.25 }, { hz: 3420, t60: 0.2, gain: 0.15 }], diffuse: { ms: 11, t60: 0.22, level: 0.6 } });
      bodyGain = 0.004 * bodyAmt * bodyAmt;
      for (const pl of players) pl.rad.set({ size: pl.inst.bell, beaming: pl.inst.beaming, angle: clamp(axis + pl.identity.spread('axis', 0, 0.05), 0, 1) });
    }
    let bodyGain = 0.01;

    function buildMic(): void {
      const section_ = P > 1;
      const size = section_ ? 2.5 + 0.4 * P : 1.3;
      // MicPair's size is fixed at construction; positions are relative to it, so a section is spread
      // over the pair's length and a soloist's mouthpiece and bell sit at its two ends.
      const spread = eff('spread') / 100;
      const nb = Math.min(MAXV, P + 3);
      if (nb !== NB) { NB = nb; mic = new MicPair(sr, NB + 2, { size: 1.5 }); SRC_MOUTH = NB; SRC_WALL = NB + 1; }
      for (let i = 0; i < MAXV; i++) srcOf[i] = i < P ? i : P + ((i - P) % (NB - P));
      for (let k = 0; k < NB; k++) {
        const pan = k < P ? section.players[k]!.pan : extras.players[k - P]!.pan;
        const x = section_ || k >= P ? 0.5 + 0.45 * pan * (0.4 + 0.6 * spread) : 0.82;
        mic.setSource(k, { x: clamp(x, 0, 1), spread: 0.15 });
      }
      mic.setSource(SRC_MOUTH, { x: section_ ? 0.5 : 0.2, mechanical: true });
      mic.setSource(SRC_WALL, { x: 0.5, spread: 0.9 });
      mic.setPerspective({ distance: eff('distance') / 100, position: eff('position') / 100, width: eff('width') / 100, air: eff('air') / 100 });
      void size;
    }

    function sync(): void {
      if (dirtyModel) { dirtyModel = false; buildModel(); }
      if (dirtyEns) { dirtyEns = false; buildEnsemble(); }
      if (dirtyStyle) { dirtyStyle = false; buildStyle(); }
      if (dirtyMic) { dirtyMic = false; buildMic(); }
    }

    /** The dynamic a velocity asks for (§3.3), through TOUCH. */
    const dynOf = (vel: number): number => Math.pow(clamp(vel, 0, 1), 0.6 + 0.8 * (1 - eff('touch') / 100));
    const expr = () => eff('dynamic') / 100;

    function inRange(inst: Instrument, n: number): boolean { return n >= inst.range[0] && n <= inst.range[1]; }

    /** Divide the held notes among the players: `into[i]` = index into `notes` (−1: rests). */
    function divide(notes: readonly Held[]): void {
      into.fill(-1);
      const m = notes.length;
      if (m === 0) return;
      const homo = seatInst.every((x) => x === seatInst[0]);
      if (homo) {
        const pitches = notes.map((h) => h.note);
        section.assign(pitches, into);
        for (let i = P; i < MAXV; i++) into[i] = -1;
        return;
      }
      // A mixed section: each note to the free player whose comfortable range suits it best, top down.
      const free = new Array<boolean>(P).fill(true);
      const order = notes.map((_, k) => k).sort((a, b) => notes[b]!.note - notes[a]!.note);
      for (const k of order) {
        const n = notes[k]!.note; let best = -1; let bc = Infinity;
        for (let i = 0; i < P; i++) {
          if (!free[i]) continue;
          const r = seatInst[i]!.range;
          const c = (n < r[2] ? r[2] - n : n > r[3] ? n - r[3] : 0) * 10 + Math.abs(n - (r[2] + r[3]) / 2) * 0.1 + i * 0.01;
          if (c < bc) { bc = c; best = i; }
        }
        if (best >= 0) { into[best] = k; free[best] = false; }
      }
    }

    function onsetFor(h: Held, pl: Player, legato: boolean, repeated: boolean): { onset: Onset; why: string } {
      if (h.art > 0) return { onset: ONSETS[h.art - 1]!, why: 'as written' };
      const a = Math.round(p.artic!);
      if (a > 0) return { onset: ONSETS[clamp(a - 1, 0, ONSETS.length - 1)]!, why: `ARTIC ${ARTIC_OPTIONS[a]}` };
      if (legato) {
        // A trombone cannot slur across slide positions without a glissando: a soft "da" tongue.
        if (pl.inst.slide && pl.fing && pl.speaking) {
          const f = finger(pl.inst, tuneHz(h.note), pl.fing);
          if (f.semis !== pl.fing.semis) return { onset: 'soft', why: 'legato over a slide change: soft tongue' };
        }
        return { onset: 'legato', why: 'overlapping notes: slurred' };
      }
      if (repeated) return { onset: 'tongued', why: 'repeated note: re-tongued, the air column still ringing' };
      const d = dynOf(h.vel) * expr();
      if (d < 0.14) return { onset: 'air', why: 'very soft: air-led' };
      if (d < 0.4) return { onset: 'soft', why: 'soft: gently tongued' };
      if (h.vel > 0.93) return { onset: 'accent', why: 'full velocity: accented' };
      return { onset: 'tongued', why: 'tongued' };
    }

    function flush(): void {
      if (!batch.length) return;
      sync();
      const fresh = batch.sort((a, b) => b.note - a.note); batch = [];
      const at = { frame: batchFrame };
      // Seeds by pitch order (the order notes of a chord arrive in does not matter).
      for (const h of fresh) h.seed = variation.onset(h.note, h.seed || undefined);
      // A note struck again while held replaces itself.
      for (const h of fresh) for (const o of held) if (!o.gone && o.note === h.note) o.gone = true;
      let older = held.filter((o) => !o.gone);
      // Overlap: more notes than players and some were already sounding, so the newest are slurs from the
      // nearest held ones (a solo line played legato, an inner voice moving), not a chord.
      let count = older.length + fresh.length;
      for (const h of fresh) {
        if (count <= P || !older.length) break;
        let best: Held | null = null;
        for (const o of older) if (!best || Math.abs(o.note - h.note) < Math.abs(best.note - h.note)) best = o;
        best!.gone = true; h.from = best!.note; count--;
        older = older.filter((o) => o !== best);
      }
      for (let i = held.length - 1; i >= 0; i--) if (held[i]!.gone) held.splice(i, 1);
      held.push(...fresh);
      const notes = held.slice().sort((a, b) => b.note - a.note);
      divide(notes);
      // Notes no seated player took: more notes than players.
      const taken = new Set<number>();
      for (let i = 0; i < P; i++) if (into[i]! >= 0) taken.add(into[i]!);
      const over = notes.map((_, k) => k).filter((k) => !taken.has(k));
      let x = P;
      if (over.length) {
        const fix = player.resolve({
          ...at, note: notes[over[0]!]!.note, severity: 'major',
          detail: `${P === 1 ? `one ${seatInst[0]!.name}` : `${P} players`} cannot sound ${notes.length} notes at once`,
          adjustment: `left out ${over.map((k) => noteName(notes[k]!.note)).join(' ')}`,
          suggestion: 'raise PLAYERS, or give the extra notes to another track',
        });
        if (!fix) for (const k of over) { if (x >= MAXV) { player.limited(`no voice left for ${noteName(notes[k]!.note)} (8 players at most)`, { ...at, note: notes[k]!.note }); continue; } into[x++] = k; }
      }
      // Extra players no longer needed let go.
      for (let i = x; i < MAXV; i++) if (into[i] === -1 && players[i]!.note >= 0 && i >= P) players[i]!.release();
      // QUALITY: at SKETCH, players doubling a note share one model (decisions unchanged, §16.2).
      fold = new Int32Array(MAXV);
      let folded = 0;
      for (let i = 0; i < MAXV; i++) {
        if (into[i]! < 0) continue;
        fold[i] = 1;
        if (tier === 'SKETCH' && i < P) for (let j = 0; j < i; j++) if (j < P && into[j] === into[i] && fold[j]! > 0) { fold[j]!++; fold[i] = 0; folded++; break; }
      }
      if (folded) player.limited(`SKETCH: ${folded} doubling player${folded > 1 ? 's' : ''} share${folded > 1 ? '' : 's'} a model`, at);
      // Each player to its note.
      const freshSet = new Set(fresh);
      let onsetSeed = 0; for (const h of fresh) onsetSeed = (onsetSeed * 31 + h.seed) >>> 0;
      section.onsets(onsetSeed, delays);
      // Ensemble timing spreads the players around the note; the first of them speaks on it.
      const starts: [Player, number, number, string, number, number, number][] = [];
      for (let i = 0; i < MAXV; i++) {
        const pl = players[i]!;
        const k = into[i]!;
        pl.gain = db(pl.inst.level) * (fold[i]! > 0 ? fold[i]! : 1);
        if (k < 0) continue;
        if (fold[i] === 0) { if (pl.note >= 0) pl.release(); continue; }
        const h = notes[k]!;
        if (pl.note === h.note && pl.speaking && !freshSet.has(h)) continue;
        const legato = pl.speaking && (h.from >= 0 || (pl.note >= 0 && pl.note !== h.note && held.some((o) => o.note === pl.note)));
        const repeated = !pl.speaking && pl.note < 0 && pl.fing !== null && Math.abs(pl.hz - tuneHz(h.note)) < 0.01 && pl.level > 1e-5;
        const { onset, why } = onsetFor(h, pl, legato, repeated);
        let n = h.note;
        if (!inRange(pl.inst, n)) {
          const shift = n > pl.inst.range[1] ? -12 * Math.ceil((n - pl.inst.range[1]) / 12) : 12 * Math.ceil((pl.inst.range[0] - n) / 12);
          if (player.resolve({ ...at, note: h.note, severity: 'major', detail: `${noteName(n)} is outside the ${pl.inst.name}'s range (${noteName(pl.inst.range[0])}–${noteName(pl.inst.range[1])})`, adjustment: `${name(i)} plays it ${shift < 0 ? 'down' : 'up'} ${Math.abs(shift) / 12} octave${Math.abs(shift) > 12 ? 's' : ''}`, suggestion: 'choose another model, or write it in range' })) n += shift;
        }
        const hz = tuneHz(n, h.tun);
        const prev = pl.fing;
        const f = finger(pl.inst, hz, prev);
        const moved = prev && pl.speaking ? (prev.side === f.side && prev.semis === f.semis ? (prev.n === f.n ? 'same' : 'slur') : pl.inst.slide ? 'slide' : 'valve') : 'fresh';
        if (i === 0 || i >= P || freshSet.has(h)) player.infer(`${name(i)} ${noteName(h.note)}: ${why}${moved === 'slur' ? ', lip slur' : moved === 'valve' ? ', valve change' : moved === 'slide' ? `, slide to position ${f.semis + 1}` : ''}`, { ...at, note: h.note });
        // Mechanics: valves click (more when worn), the slide hisses.
        if (moved === 'valve' || (moved === 'fresh' && prev && prev.semis !== f.semis && !pl.inst.slide)) mech.trigger({ level: (0.0006 + 0.004 * style.age) * (1 + Math.abs(f.valves - (prev?.valves ?? 0))), hz: 2400 + 900 * vary.set(h.seed).unit('valve'), q: 2, decay: 0.03, click: 0.6 }, h.seed + i);
        if (moved === 'slide' || (pl.inst.slide && prev && prev.semis !== f.semis)) mech.trigger({ level: 0.0004 + 0.0012 * style.age, hz: 3500, q: 0.7, decay: 0.08 + 0.02 * Math.abs(f.semis - (prev?.semis ?? 0)) }, h.seed + 17 * i);
        const dt = i < P ? section.players[i]!.dynamics : extras.players[i - P]!.dynamics;
        base[i] = clamp(dynOf(h.vel) * (1 + h.dyn / 100) * dt, 0.02, 1);
        const d = clamp(base[i]! * expr(), 0.02, 1);
        const reg = clamp((n - pl.inst.range[2]) / Math.max(1, pl.inst.range[3] - pl.inst.range[2]), 0, 1);
        let wait = legato ? 0 : (delays[i < P ? i : 0]! / 1000) * sr * (i < P ? 1 : 0.5);
        if (onset === 'delayed') wait += (0.06 + 0.08 * vary.set(h.seed).unit('delay', i)) * sr;
        pl.note = h.note;
        breathTold[i] = -1;
        starts.push([pl, hz, d, onset, reg, (h.seed + i * 0x9e3779b1) >>> 0, legato || onset === 'delayed' ? -wait : wait]);
      }
      let early = Infinity;
      for (const st of starts) if (st[6] >= 0) early = Math.min(early, st[6]);
      if (!Number.isFinite(early)) early = 0;
      for (const [pl, hz, d, onset, reg, seed, w] of starts) pl.play(hz, d, onset as Onset, reg, seed, Math.round(w >= 0 ? w - early : -w));
    }

    function off(n: number): void {
      const k = held.findIndex((h) => h.note === n && !h.gone);
      if (k < 0) return; // taken over by a slur, or never held
      held.splice(k, 1);
      for (const pl of players) if (pl.note === n) pl.release();
    }

    /** Control rate: breathing (§12.9, §12.10). */
    function breaths(): void {
      const auto = Math.round(p.breaths!) === 0;
      for (let i = 0; i < MAXV; i++) {
        const pl = players[i]!;
        if (!pl.speaking || pl.note < 0) continue;
        const r = pl.breath.reserve;
        if (auto && i < P && P > 1 && r < breathPoint[i]!) {
          // Staggered: breathe only while someone else holds this note and nobody on it is breathing.
          let partner = -1; let breathing = false;
          for (let j = 0; j < P; j++) {
            if (j === i || players[j]!.note !== pl.note) continue;
            if (players[j]!.phase === 4) breathing = true;
            else if (players[j]!.speaking && players[j]!.breath.reserve > breathPoint[j]! * 0.8) partner = j;
          }
          if (partner >= 0 && !breathing) {
            pl.takeBreath();
            player.infer(`${name(i)} breathes; ${name(partner)} holds the ${noteName(pl.note)}`, { frame: now, note: pl.note });
            continue;
          }
        }
        if (r <= (auto ? 0.02 : 0) && breathTold[i] !== pl.note) {
          breathTold[i] = pl.note;
          const fix = player.resolve({
            frame: now, note: pl.note, severity: 'major',
            detail: `${name(i)}'s ${noteName(pl.note)} outlasts a breath${P > 1 ? ' and no other player shares the part' : ''}`,
            adjustment: `${name(i)} breathes; the ${noteName(pl.note)} breaks briefly`,
            suggestion: P > 1 ? 'double the part, or leave a rest to breathe' : 'leave a rest to breathe, or split the phrase',
          });
          if (fix) pl.takeBreath();
        }
      }
    }

    const proc: DeviceProcessor = {
      reports: player.report,
      at(f) { if (batch.length && f !== batchFrame) flush(); frame = f; variation.at(f); },
      noteFx(n, id, v) {
        const e = fx.get(n) ?? { art: 0, dyn: 0, tun: 0, v: 0 };
        if (id === 'art') e.art = Math.round(v); else if (id === 'dyn') e.dyn = v; else if (id === 'tun') e.tun = v; else if (id === 'var') e.v = v;
        fx.set(n, e);
      },
      noteOn(n, vel) {
        if (batch.length && frame !== batchFrame) flush();
        batchFrame = frame;
        const e = fx.get(n); fx.delete(n);
        batch.push({ note: n, vel, frame, seed: e?.v ?? 0, art: e?.art ?? 0, dyn: e?.dyn ?? 0, tun: e?.tun ?? 0, gone: false, from: -1 });
      },
      noteOff(n) {
        // A note-off in the same instant as its own note-on (a zero-length note) still plays it.
        flush();
        off(n);
      },
      panic() {
        batch = []; held.length = 0; fx.clear();
        for (const pl of players) pl.silence();
        body.clear(); mech.clear(); wall.clear(); wallLp = 0; mic.clear(); variation.reset();
      },
      param(id, v) {
        p[id] = v;
        if (id === 'model') { model = MODELS[clamp(Math.round(v), 0, MODELS.length - 1)]!; dirtyModel = true; dirtyEns = true; dirtyStyle = true; dirtyMic = true; return; }
        if (id === 'players') { dirtyModel = true; dirtyEns = true; return; }
        if (id === 'identity' || id === 'spread' || id === 'sync' || id === 'tuning') { dirtyEns = true; dirtyMic = true; return; }
        if (id === 'quality') { tier = qualityTier(v); dirtyStyle = true; return; }
        if (id === 'performer') { player.mode = performerMode(v); return; }
        if (id === 'distance' || id === 'position' || id === 'width' || id === 'air') { dirtyMic = true; dirtyStyle = true; return; }
        if (id === 'dynamic') {
          sync();
          for (let i = 0; i < MAXV; i++) { const pl = players[i]!; if (pl.speaking && pl.note >= 0) pl.express(clamp(base[i]! * expr(), 0.02, 1)); }
          return;
        }
        if (id === 'tune' || id === 'volume' || id === 'artic' || id === 'breaths') { if (id === 'volume') dirtyStyle = true; return; }
        dirtyStyle = true;
      },
      render(out, off_, frames, ctx) {
        flush();
        sync();
        const live_ = MAXV;
        for (let j = 0; j < frames; j++) {
          now = ctx.frame + j;
          if (++ctl >= CTL) { ctl = 0; breaths(); }
          // The section's drift is slow: it moves every ENS samples.
          if (++ens >= ENS) { ens = 0; section.next(); extras.next(); }
          let wallIn = 0; let inner = 0; let mouth = 0;
          for (let i = 0; i < live_; i++) {
            const pl = players[i]!;
            if (pl.phase === 0 && pl.level === 0 && pl.bore.idle) { pl.out = 0; pl.mouth = 0; pl.inner = 0; pl.rest(); continue; }
            const dyn = pl.dyn;
            pl.sectionCents = (i < P ? section.cents(i) : extras.cents(i - P)) * (0.5 + 0.7 * dyn);
            pl.tick();
            if (pl.out !== 0) { mic.input(srcOf[i]!, pl.out * direct); wallIn += pl.out; }
            mouth += pl.mouth; inner += pl.inner;
          }
          mic.input(SRC_MOUTH, mouth);
          // The wall behind: a delayed, softened reflection of every bell.
          wall.write(wallIn);
          const wv = wall.read((wallMs * sr) / 1000);
          wallLp += (wv - wallLp) * 0.35;
          if (wallLp > -1e-20 && wallLp < 1e-20) wallLp = 0;
          if (wallLp !== 0) mic.input(SRC_WALL, wallLp * wallGain);
          if (bodyGain > 0) { const b = body.process(inner * bodyGain); if (b !== 0) mic.input(SRC_WALL, b); }
          const m = mech.next(); if (m !== 0) mic.input(SRC_MOUTH, m);
          mic.process(o2);
          out[(off_ + j) * 2] = safe(o2[0]! * outGain);
          out[(off_ + j) * 2 + 1] = safe(o2[1]! * outGain);
        }
      },
      // The instrument is its parameters; the performer's state is not saved. A load seats rested players.
      getState: () => ({ brass: 1 }),
      setState() {
        batch = []; variation.reset();
        dirtyEns = true; sync();
        // A restored instance starts rested; a player still sounding forgets once it falls silent.
        for (const pl of players) { if (pl.phase === 0) pl.forget(); else pl.forgetAtRest = true; }
      },
    };
    sync();
    return proc;
  },
};
