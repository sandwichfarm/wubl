/**
 * The drummer (§11.11–11.13): a performer between the written notes and the kit. It has no DSP, so a
 * passage can be checked without rendering (`checkPerformance`).
 *
 * - Four limbs. The right foot plays the kick, the left foot the hi-hat pedal; time-keeping (hats,
 *   ride) goes to the dominant hand, a backbeat under it to the other hand, and runs on the drums are
 *   stuck hand to hand by their place on the sixteenth grid. The hand a note gets never depends on how
 *   many notes came before it, so editing one note does not re-stick the rest (§15.1). Auxiliary
 *   percussion (shaker, claps, hand drums, wood, tambourine, swells) is a second player.
 * - Timing is a set of tendencies, not jitter (§11.12): a global pocket (how far behind or on top of
 *   the beat), each voice's own placement (kick on it, snare late, ghosts and fills leaning), stroke
 *   timing scaled by MOVEMENT and LIFE, a slow phrase drift over bars, and swing on the off sixteenths.
 *   Only delays: a note is never played before it arrives, and with the transport stopped (live
 *   playing) nothing is moved at all. The first stroke of a phrase sets the grid and is never moved.
 * - Velocity is read in context (§11.13): ghost notes and accents become different strokes (stick
 *   height, where on the head, which hand), a quick second stroke on the same hand is a rebound, very
 *   fast repeats on the snare are a buzz. AUTO off, or the PLAIN articulation, plays velocities literally.
 * - FREE plays everything written and reports what a person could not play (`infeasible`); ASSIST
 *   resolves minor conflicts (moving a stroke to the free hand, leaving out a time-keeping stroke that
 *   needs a hand already busy); HUMAN also turns impossible repeats into rebounds. Every change is
 *   reported `adjusted` through `PlayerModel` (§13.2).
 */
import { AcousticIdentity, PlayerModel, Variation, performerMode, type EntryAt } from '@wubl/device';
import { valueNoise } from './dsp.ts';
import { ARTICULATIONS, V, VOICES, type Articulation } from './params.ts';

export type Limb = 'RH' | 'LH' | 'RF' | 'LF' | 'AUX';

/** A written note, as it arrives. */
export interface Hit {
  readonly frame: number;
  readonly voice: number;
  readonly vel: number;
  /** Explicit articulation index (0 AUTO). */
  readonly art: number;
  /** Explicit strike position 1–100 (0: the kit's own). */
  readonly pos: number;
  /** 0 auto, 1 right, 2 left. */
  readonly hand: number;
  readonly path: number;
  readonly seed: number;
  /** Milliseconds since the phrase began (0 for its first onset). */
  readonly phraseMs: number;
}

export interface DrummerSettings {
  readonly performer: number; readonly auto: number;
  readonly pocket: number; readonly swing: number; readonly energy: number; readonly movement: number;
  readonly life: number; readonly touch: number;
  readonly dominant: number; readonly rebound: number; readonly grip: number; readonly accent: number;
}

/** What the kit is asked to play. */
export interface Stroke {
  readonly voice: number;
  /** Frames after the written note (≥ 0). */
  delay: number;
  /** 0–1: stick speed. */
  energy: number;
  /** Multiplier on the implement's hardness (stick height, grip). */
  hardness: number;
  /** Strike position 0 centre … 1 edge, or −1 for the voice's default. */
  r: number;
  art: Articulation;
  limb: Limb;
  readonly seed: number;
  /** A rebound: the stick bouncing, not a new stroke. */
  rebound: boolean;
  /** Left out by an ASSIST/HUMAN decision (reported). */
  dropped: boolean;
  readonly path: number;
  readonly vel: number;
}

const HANDS_VOICES = new Set([V.CH, V.OH, V.RIDE, V.CRASH, V.SNARE, V.RIM, V.TOM, V.MTOM, V.HTOM, V.BRUSH, V.SWEEP]);
const TIMEKEEPING = new Set([V.CH, V.OH, V.RIDE]);
const DRUMS = new Set([V.SNARE, V.RIM, V.TOM, V.MTOM, V.HTOM, V.BRUSH]);
const TOMS = new Set([V.TOM, V.MTOM, V.HTOM]);
/** Where each kit piece sits (cm, drummer's view, x left→right, y away from the throne). */
const PLACE: Readonly<Record<number, readonly [number, number]>> = {
  [V.CH]: [-45, 25], [V.OH]: [-45, 25], [V.SNARE]: [-15, 30], [V.RIM]: [-15, 30], [V.BRUSH]: [-15, 30], [V.SWEEP]: [-15, 30],
  [V.HTOM]: [-5, 55], [V.MTOM]: [25, 55], [V.TOM]: [45, 25], [V.RIDE]: [60, 55], [V.CRASH]: [-35, 70],
};
/** Per voice: mean lateness and spread at POCKET +50 (ms), from §11.12's intimate downtempo profile. */
const LATE: Readonly<Record<number, readonly [number, number]>> = {
  [V.KICK]: [1.5, 1.5], [V.SNARE]: [15, 4], [V.CH]: [2, 2], [V.OH]: [2, 2], [V.PH]: [2, 2], [V.RIDE]: [3, 2], [V.CRASH]: [2, 2],
  [V.TOM]: [7, 3], [V.MTOM]: [7, 3], [V.HTOM]: [7, 3], [V.RIM]: [12, 4], [V.CLAP]: [10, 4], [V.BRUSH]: [10, 4],
  [V.SHAKER]: [5, 2], [V.PERC]: [5, 3], [V.FRAME]: [5, 3], [V.WOOD]: [4, 3], [V.TAMB]: [5, 3], [V.SWEEP]: [0, 0], [V.SWELL]: [0, 0],
};
/** Pushing (POCKET below 0): the kit on top of the beat, the snare barely late. */
const PUSH: Readonly<Record<number, number>> = { [V.SNARE]: 3, [V.RIM]: 3, [V.CLAP]: 3, [V.BRUSH]: 3 };

const art = (i: number): Articulation => ARTICULATIONS[Math.max(0, Math.min(ARTICULATIONS.length - 1, Math.round(i)))]!;

export class Drummer {
  readonly player: PlayerModel;
  private readonly v = new Variation();
  /** Each hand's and foot's last stroke: frame, voice, energy. */
  private readonly lastAt: Record<Limb, number> = { RH: -1e12, LH: -1e12, RF: -1e12, LF: -1e12, AUX: -1e12 };
  private readonly lastVoice: Record<Limb, number> = { RH: -1, LH: -1, RF: -1, LF: -1, AUX: -1 };
  private readonly lastE: Record<Limb, number> = { RH: 0, LH: 0, RF: 0, LF: 0, AUX: 0 };
  private lastSnare = -1e12;
  private lastTom = -1e12; private fillN = 0;
  /** Inferences already reported in this phrase (kept short, §13.2). */
  private readonly told = new Set<string>();
  private phraseFrame = -1;

  constructor(readonly sampleRate: number, private readonly identity: () => AcousticIdentity, module = 'SKIN') {
    this.player = new PlayerModel(module, 'FREE');
  }

  reset(): void {
    for (const k of Object.keys(this.lastAt) as Limb[]) { this.lastAt[k] = -1e12; this.lastVoice[k] = -1; this.lastE[k] = 0; }
    this.lastSnare = -1e12; this.lastTom = -1e12; this.fillN = 0; this.told.clear(); this.phraseFrame = -1;
  }

  /** Where an entry happened: the note and its frame. The host places it by bar and beat in the clip. */
  private where(h: Hit, _bpm: number): EntryAt {
    return { note: 36 + h.voice, frame: h.frame };
  }

  private infer(key: string, detail: string, at: EntryAt): void {
    if (this.told.has(key)) return;
    this.told.add(key);
    this.player.infer(detail, at);
  }

  /**
   * Resolve the notes that land on one frame (a chord: everything written for this instant) into
   * strokes. `bpm` places them on the grid; `playing` false means live input (no timing moves).
   */
  resolve(hits: readonly Hit[], s: DrummerSettings, bpm: number, playing: boolean): Stroke[] {
    const sr = this.sampleRate;
    this.player.mode = performerMode(s.performer);
    const id = this.identity();
    const life = s.life / 50; const move = s.movement / 50;
    const dom: Limb = s.dominant >= 0.5 ? 'LH' : 'RH';
    const non: Limb = dom === 'RH' ? 'LH' : 'RH';
    const sixteenth = 60000 / Math.max(20, bpm) / 4;
    const strokes: Stroke[] = [];
    if (hits.length && hits[0]!.phraseMs === 0 && this.phraseFrame !== hits[0]!.frame) { this.told.clear(); this.phraseFrame = hits[0]!.frame; }
    const chordHasTime = hits.some((h) => TIMEKEEPING.has(h.voice));
    for (const h of hits) {
      const vr = this.v.set(h.seed);
      const written = art(h.art);
      const literal = s.auto < 0.5 || written === 'PLAIN';
      const at = this.where(h, bpm);
      // Energy: TOUCH bends the velocity curve, ENERGY is how hard this drummer plays overall.
      const gamma = Math.pow(2, s.touch / 100);
      let e = Math.pow(Math.max(0, Math.min(1, h.vel)), gamma) * (0.65 + 0.7 * s.energy / 100);
      let hardness = 1; let r = h.pos > 0 ? h.pos / 100 : -1; let a: Articulation = written === 'AUTO' || written === 'PLAIN' ? 'AUTO' : written;
      // Read the velocity in context.
      if (!literal && a === 'AUTO' && (DRUMS.has(h.voice) || TIMEKEEPING.has(h.voice))) {
        const ghostAt = 0.32 + 0.1 * (s.touch / 100);
        if (h.vel < ghostAt) { a = 'GHOST'; this.infer(`ghost-${h.voice}`, `${VOICES[h.voice]} below ${ghostAt.toFixed(2)} velocity read as ghost notes (low stick, off-centre, the other hand)`, at); }
        else if (h.vel > 0.86) { a = 'ACCENT'; this.infer(`accent-${h.voice}`, `${VOICES[h.voice]} above 0.86 velocity read as accents (full stroke${h.voice === V.SNARE && h.vel > 0.97 && s.accent >= 60 ? ', rimshot' : ''})`, at); }
      }
      const depth = literal ? 0 : s.accent / 100;
      if (a === 'GHOST') { e *= 1 - 0.35 * depth; hardness *= 0.75; if (r < 0) r = 0.55 + 0.1 * vr.unit('gr'); }
      if (a === 'ACCENT') { e = Math.min(1, e * (1 + 0.2 * depth)); hardness *= 1.1; if (r < 0 && DRUMS.has(h.voice)) r = 0.18; if (h.voice === V.SNARE && h.vel > 0.97 && depth >= 0.6) a = 'RIMSHOT'; }
      // Stroke-to-stroke variation (the hands are not machines): energy, hardness, place.
      if (!literal) {
        e *= 1 + 0.06 * life * move * vr.normal('e');
        hardness *= 1 + 0.08 * life * vr.normal('h');
      }
      strokes.push({ voice: h.voice, delay: 0, energy: Math.max(0, Math.min(1, e)), hardness, r, art: a, limb: 'AUX', seed: h.seed, rebound: false, dropped: false, path: h.path, vel: h.vel });
    }

    // Limbs.
    const handOf = (st: Stroke, h: Hit): Limb => {
      if (h.hand === 1) return 'RH';
      if (h.hand === 2) return 'LH';
      if (TIMEKEEPING.has(st.voice)) return dom;
      if (st.voice === V.SWEEP) return non;
      if (st.voice === V.CRASH) return dom;
      if (chordHasTime || st.art === 'GHOST') return non;
      const n16 = Math.round(h.phraseMs / sixteenth);
      return n16 % 2 === 0 ? dom : non;
    };
    const used = new Map<Limb, Stroke>();
    for (let i = 0; i < strokes.length; i++) {
      const st = strokes[i]!; const h = hits[i]!;
      if (st.voice === V.KICK) st.limb = 'RF';
      else if (st.voice === V.PH) st.limb = 'LF';
      else if (!HANDS_VOICES.has(st.voice)) st.limb = 'AUX';
      else {
        let limb = handOf(st, h);
        if (used.has(limb) && h.hand === 0) { const other: Limb = limb === 'RH' ? 'LH' : 'RH'; if (!used.has(other)) limb = other; }
        st.limb = limb;
      }
      if (st.limb === 'RH' || st.limb === 'LH') {
        if (used.has(st.limb)) {
          // Three or more hand strokes at once (or two forced onto one hand).
          const other = used.get(st.limb)!;
          const victim = TIMEKEEPING.has(st.voice) || (!TIMEKEEPING.has(other.voice) && st.energy <= other.energy) ? st : other;
          const at = this.where(hits[strokes.indexOf(victim)] ?? h, bpm);
          if (this.player.resolve({ ...at, detail: `${VOICES[st.voice]} and ${VOICES[other.voice]} need the ${st.limb === 'RH' ? 'right' : 'left'} hand at once, the other hand is busy`, adjustment: `${VOICES[victim.voice]} stroke left out`, severity: TIMEKEEPING.has(victim.voice) ? 'minor' : 'major', suggestion: `move ${VOICES[victim.voice]} off this beat or write it for a foot` })) victim.dropped = true;
          if (victim === other) used.set(st.limb, st);
        } else used.set(st.limb, st);
      }
    }

    // Feasibility over time, per limb, and rebounds.
    const late = new Float64Array(strokes.length);
    for (let i = 0; i < strokes.length; i++) {
      const st = strokes[i]!; const h = hits[i]!;
      if (st.dropped || st.limb === 'AUX') continue;
      const literal = s.auto < 0.5 || art(h.art) === 'PLAIN';
      const dtMs = ((h.frame - this.lastAt[st.limb]) * 1000) / sr;
      const prevV = this.lastVoice[st.limb];
      const at = this.where(h, bpm);
      const foot = st.limb === 'RF' || st.limb === 'LF';
      const minMs = foot ? 75 : 55;
      let travel = 0;
      if (!foot && prevV >= 0 && PLACE[prevV] && PLACE[st.voice]) {
        const [x0, y0] = PLACE[prevV]!; const [x1, y1] = PLACE[st.voice]!;
        travel = Math.hypot(x1 - x0, y1 - y0) / 4; // about 4 m/s across the kit: cm → ms
      }
      const need = Math.max(prevV === st.voice ? (foot ? 75 : 35) : minMs, travel + 25);
      if (dtMs < need) {
        const other: Limb | null = st.limb === 'RH' ? 'LH' : st.limb === 'LH' ? 'RH' : null;
        const otherFree = other !== null && !used.has(other) && ((h.frame - this.lastAt[other]) * 1000) / sr >= minMs;
        if (otherFree && h.hand === 0) {
          if (this.player.resolve({ ...at, detail: `${st.limb === 'RH' ? 'right' : 'left'} hand cannot play ${VOICES[st.voice]} ${dtMs.toFixed(0)} ms after ${VOICES[prevV] ?? 'its last stroke'}`, adjustment: `${VOICES[st.voice]} moved to the ${other === 'RH' ? 'right' : 'left'} hand`, severity: 'minor', suggestion: `stick it with the other hand` })) st.limb = other!;
        } else if (prevV === st.voice && dtMs >= (foot ? 30 : 18)) {
          if (this.player.resolve({ ...at, detail: `${foot ? 'a single pedal' : 'one hand'} cannot play two full ${VOICES[st.voice]} strokes ${dtMs.toFixed(0)} ms apart`, adjustment: 'second stroke played as a rebound', severity: 'major', suggestion: foot ? 'use a double pedal or space the kicks' : 'alternate hands' })) { st.rebound = true; st.energy *= 0.6; }
        } else {
          // Nothing else is free: a person plays it as soon as the limb arrives, or, when that is too
          // late to still be this note, leaves it out.
          // Timing never moves for live input, PLAIN notes or a phrase's first stroke: there the stroke
          // comes from wherever the stick is, softer.
          const wait = need - dtMs;
          const fixed = !playing || art(h.art) === 'PLAIN' || h.phraseMs === 0;
          const fix = wait > 25 ? `${VOICES[st.voice]} stroke left out` : fixed ? `${VOICES[st.voice]} played on time but softer, from wherever the ${foot ? 'beater' : 'stick'} is` : `${VOICES[st.voice]} played ${wait.toFixed(0)} ms late, when the ${foot ? 'foot' : 'hand'} gets there`;
          if (this.player.resolve({ ...at, detail: `${VOICES[st.voice]} is ${dtMs.toFixed(0)} ms after ${VOICES[prevV] ?? 'the last stroke'} on the same ${foot ? 'foot' : 'hand'} (needs ${need.toFixed(0)} ms)`, adjustment: fix, severity: 'major', suggestion: 'space the notes or give one to the other hand' })) {
            if (wait > 25) { st.dropped = true; continue; }
            if (fixed) st.energy *= 0.6; else late[i] = wait;
          }
        }
      }
      // A quick second stroke on the same hand and drum is a rebound: the stick bouncing.
      if (!literal && !foot && prevV === st.voice && dtMs < Math.min(150, sixteenth * 1.1) && dtMs >= 18) {
        st.rebound = true;
        st.energy = Math.min(st.energy, this.lastE[st.limb] * (0.7 + 0.25 * s.rebound / 100) + 0.05);
        this.infer(`rebound-${st.voice}`, `${VOICES[st.voice]} doubles on one hand read as rebounds (second stroke from the bounce)`, at);
      }
      if (!literal && st.voice === V.SNARE && st.art === 'AUTO' && h.frame - this.lastSnare < 0.055 * sr) {
        st.art = 'BUZZ';
        this.infer('buzz', 'snare repeats under 55 ms read as a buzz roll', at);
      }
    }

    // Timing: delays only (§11.12), scheduled playback only, never the phrase's first stroke.
    for (let i = 0; i < strokes.length; i++) {
      const st = strokes[i]!; const h = hits[i]!;
      if (late[i]! > 0) st.delay = Math.round((late[i]! * sr) / 1000);
      if (!playing || h.phraseMs === 0 || art(h.art) === 'PLAIN') continue;
      const vr = this.v.set(h.seed);
      const p = s.pocket / 50;
      const [mean, spread] = LATE[st.voice] ?? [4, 2];
      let ms = p >= 0 ? mean * p : (PUSH[st.voice] ?? 0) * Math.max(0, 1 + p);
      if (st.art === 'GHOST') ms = Math.max(0, ms * 0.4 + 5 * vr.normal('gt') * (s.movement / 50));
      // Left and right hands place notes differently.
      if (st.limb === 'LH' || st.limb === 'RH') ms += (st.limb === (s.dominant >= 0.5 ? 'RH' : 'LH') ? 1.5 : 0) * life;
      // The shaker leans on its forward movements and drags its returns.
      if (st.voice === V.SHAKER) ms += (Math.round(h.phraseMs / sixteenth) % 2 ? 4 : 0) * Math.abs(p);
      // Fills: each further tom stroke a little earlier, into the resolution.
      if (TOMS.has(st.voice)) { this.fillN = h.frame - this.lastTom < 0.3 * sr ? this.fillN + 1 : 0; ms = Math.max(0, ms - 1.6 * this.fillN); }
      if (st.rebound) ms = Math.max(0, ms - 2);
      // Stroke timing and phrase drift.
      ms += spread * move * life * 0.5 * vr.normal('t');
      ms += 2.5 * life * (0.5 + 0.5 * valueNoise(id.hash('phrase-drift'), (h.phraseMs / 60000) * bpm / 8));
      // Swing: the off sixteenths late, up to a triplet feel.
      if (s.swing > 0) { const g = h.phraseMs / sixteenth; const n = Math.round(g); if (Math.abs(g - n) < 0.2 && n % 2) ms += (s.swing / 100) * sixteenth / 3; }
      st.delay = Math.max(0, Math.round(((ms + late[i]!) * sr) / 1000));
    }
    // Remember (after the whole chord, so its members do not depend on their order).
    for (let i = 0; i < strokes.length; i++) {
      const st = strokes[i]!; const h = hits[i]!;
      if (TOMS.has(st.voice)) this.lastTom = h.frame;
      if (st.voice === V.SNARE) this.lastSnare = h.frame;
      if (st.dropped) continue;
      this.lastAt[st.limb] = h.frame; this.lastVoice[st.limb] = st.voice; this.lastE[st.limb] = st.energy;
    }
    return strokes;
  }
}

/** Run the performer over a passage without rendering (§13.3): the strokes and the report. */
export function checkPerformance(hits: readonly Hit[], s: DrummerSettings, bpm: number, sampleRate = 48000, identity = new AcousticIdentity(42, 'skin')): { strokes: Stroke[]; report: ReturnType<PlayerModel['report']['report']> } {
  const d = new Drummer(sampleRate, () => identity);
  const sorted = [...hits].sort((a, b) => a.frame - b.frame);
  const strokes: Stroke[] = [];
  for (let i = 0; i < sorted.length;) {
    let j = i; while (j < sorted.length && sorted[j]!.frame === sorted[i]!.frame) j++;
    strokes.push(...d.resolve(sorted.slice(i, j), s, bpm, true));
    i = j;
  }
  return { strokes, report: d.player.report.report({ inferred: true }) };
}
