/**
 * Performers (LI-001 §6, §8.8, §11.11, §12.9, §13.2): what the player decides, kept apart from how it
 * sounds. `PlayerModel` is the one gate through which a written note may be changed, and it is free
 * of DSP, so a passage can be checked over an event list without rendering (0b's `check_performance`).
 * `BreathPerformer` is the breath of BREATH and BRASS. `Ensemble` is N related players with a shared
 * intention.
 *
 * Decisions are causal (they follow the performer's state) and never depend on QUALITY.
 */
import { AcousticIdentity, Variation, hash32 } from './identity.ts';
import { OrganicModulator } from './organic.ts';
import { ReportCollector, type EntryAt, type PerformerMode } from './report.ts';
import { qualityDetail, type QualityTier } from './quality.ts';

/** A written passage the configured player cannot play as written. */
export interface Problem extends EntryAt {
  /** What the passage asks: "right hand cannot reach floor tom and ride within 40 ms". */
  readonly detail: string;
  /** What the player would do instead: "ride stroke moved to left hand". */
  readonly adjustment: string;
  /** ASSIST fixes only minor problems; HUMAN fixes both. Default minor. */
  readonly severity?: 'minor' | 'major';
  /** What the writer could change (reported when played as written). */
  readonly suggestion?: string;
}

/**
 * FREE plays everything written. ASSIST resolves minor conflicts. HUMAN follows the player's
 * constraints. Every change is reported `adjusted`; everything played as written that the player could
 * not have played is reported `infeasible` (§11.11, §13.2).
 */
export class PlayerModel {
  mode: PerformerMode;
  readonly report: ReportCollector;
  constructor(module: string | ReportCollector, mode: PerformerMode = 'FREE') {
    this.report = typeof module === 'string' ? new ReportCollector(module) : module;
    this.mode = mode;
  }

  /**
   * Whether to apply `p.adjustment`. True only in ASSIST (minor problems) and HUMAN, and then the change
   * is reported `adjusted`; otherwise the passage is played as written and reported `infeasible`.
   */
  resolve(p: Problem): boolean {
    const at: EntryAt = { event: p.event, note: p.note, frame: p.frame, bar: p.bar, beat: p.beat };
    const fix = this.mode === 'HUMAN' || (this.mode === 'ASSIST' && (p.severity ?? 'minor') === 'minor');
    if (fix) this.report.adjusted(`${p.adjustment} (${p.detail})`, this.mode, at);
    else this.report.infeasible(p.detail, at, p.suggestion);
    return fix;
  }
  /** Record an interpretation the module chose with no explicit instruction. */
  infer(detail: string, at: EntryAt = {}): void { this.report.inferred(detail, at); }
  /** Record a technical limit (polyphony, QUALITY) that affected the result (§16.2). */
  limited(detail: string, at: EntryAt = {}): void { this.report.limited(detail, at); }
}

export interface BreathOptions {
  /** Seconds of mezzo-forte, mid-register playing a full breath lasts (default 10). */
  readonly capacity?: number;
  /** Seconds for a full inhalation in a rest (default 0.8). */
  readonly inhale?: number;
  /** Embouchure stability 0–1 (default 0.7): how little pressure wavers. */
  readonly stability?: number;
}

/**
 * A player's breath (§9.4, §12.9), shared by BREATH and BRASS: reserve, pressure, effort and recovery.
 * `next()` gives the blowing pressure each sample (≥ 0, ≈ the intended dynamic plus fluctuation).
 *
 * Long, loud, high notes cost more air and effort; effort shows only as a little more pressure
 * wavering. Running out never cuts or shortens a written note: it is played and reported `infeasible`
 * once per note. Rests of more than 0.15 s refill the reserve; after a full breath and two seconds of
 * rest the player is fully recovered (no trace of the phrase before).
 */
export class BreathPerformer {
  reserve = 1;
  pressure = 0;
  effort = 0;
  blowing = false;
  private dyn = 0; private reg = 0.5;
  private aAtt = 0; private readonly aRel: number; private readonly aEffort: number;
  private fragile = 0; private readonly fragileK: number;
  private rest = 0;
  private told = false;
  private at: EntryAt = {};
  private readonly capacity: number; private readonly inhale: number; private readonly stability: number;
  private readonly wobble: OrganicModulator;
  private readonly identity: AcousticIdentity;

  constructor(readonly sampleRate: number, identity: AcousticIdentity, opts: BreathOptions = {}, readonly player: PlayerModel | null = null) {
    this.identity = identity;
    this.capacity = Math.max(1, (opts.capacity ?? 10) * (1 + identity.spread('breath-capacity', 0, 0.1)));
    this.inhale = Math.max(0.1, opts.inhale ?? 0.8);
    this.stability = Math.max(0, Math.min(1, (opts.stability ?? 0.7) + identity.spread('breath-stability', 0, 0.05)));
    this.aRel = 1 - Math.exp(-1 / (0.03 * sampleRate));
    this.aEffort = 1 - Math.exp(-1 / (2.5 * sampleRate));
    this.fragileK = Math.exp(-1 / (0.15 * sampleRate));
    this.wobble = new OrganicModulator(sampleRate, { seed: identity.hash('breath'), rate: 7, octaves: 3 });
  }

  /** Air used per second at this dynamic and register, as a fraction of a full breath. */
  rate(dynamic: number, register: number): number {
    const d = clamp01(dynamic); const r = clamp01(register);
    return ((0.25 + 1.5 * d * d) * (0.75 + 0.5 * r)) / this.capacity;
  }
  /** Seconds left at this dynamic and register from the current reserve. */
  remaining(dynamic: number, register: number): number { return this.reserve / Math.max(1e-9, this.rate(dynamic, register)); }

  /**
   * Begin a note (or carry on into it, legato, if already blowing). `dynamic` 0–1, `register` 0 low … 1
   * high. `seed` (the event's variation seed) shapes this onset's wavering; `at` places report entries.
   */
  start(dynamic: number, register = 0.5, at: EntryAt = {}, seed?: number): void {
    const d = clamp01(dynamic);
    if (!this.blowing) {
      // A fresh onset: soft ones take longer to speak and are more fragile (§9.4).
      this.aAtt = 1 - Math.exp(-1 / ((0.012 + 0.07 * (1 - d) * (1 - d)) * this.sampleRate));
      this.fragile = 0.08 * (1 - d) * (1 - d) * (1.2 - this.stability);
      if (seed !== undefined) this.wobble.reseed(hash32(this.identity.hash('breath'), seed));
    }
    this.blowing = true; this.dyn = d; this.reg = clamp01(register);
    this.told = false; this.at = at; this.rest = 0;
  }
  /** Expression while the note sounds. */
  setDynamic(dynamic: number): void { this.dyn = clamp01(dynamic); }
  /** End of the note: the air stops (quickly, not instantly). */
  stop(): void { this.blowing = false; this.rest = 0; }
  /** Breathe now (fills the reserve over the inhale time while not blowing). */
  breathe(): void { this.rest = Math.max(this.rest, Math.ceil(0.15 * this.sampleRate)); }

  next(): number {
    const sr = this.sampleRate;
    if (this.blowing) {
      this.reserve -= this.rate(this.dyn, this.reg) / sr;
      if (this.reserve <= 0) {
        this.reserve = 0;
        if (!this.told) {
          this.told = true;
          this.player?.report.infeasible("phrase exceeds the player's breath; played as written", this.at, 'leave a rest to breathe, or split the phrase between players');
        }
      }
      const want = clamp01(this.dyn * this.dyn * (0.6 + this.reg) * (1.4 - this.reserve));
      this.effort += (want - this.effort) * this.aEffort;
      const target = this.dyn * (this.reserve > 0 ? 1 : 0.94);
      this.pressure += (target - this.pressure) * this.aAtt;
    } else {
      this.pressure += (0 - this.pressure) * this.aRel;
      if (this.pressure < 1e-9) this.pressure = 0;
      this.effort += (0 - this.effort) * this.aEffort * 3;
      if (++this.rest > 0.15 * sr && this.reserve < 1) this.reserve = Math.min(1, this.reserve + 1 / (this.inhale * sr));
      // Fully rested: a full breath and two seconds of rest leave no trace of the phrase before.
      if (this.reserve >= 1 && this.rest > 2 * sr) this.effort = 0;
    }
    this.fragile *= this.fragileK;
    if (this.pressure === 0) return 0;
    const wav = this.wobble.next() * (0.006 + 0.04 * this.effort + 0.03 * (1 - this.stability) + this.fragile);
    const p = this.pressure * (1 + wav);
    return p > 0 ? p : 0;
  }

  reset(): void { this.reserve = 1; this.pressure = 0; this.effort = 0; this.blowing = false; this.rest = 0; this.fragile = 0; }
}

export interface EnsembleOptions {
  /** Players in the section. */
  readonly players: number;
  /** How alike their instruments are, 0–1 (default 0.6). */
  readonly kinship?: number;
  /** Spread of the players' onset tendencies, ms (default 12). */
  readonly timingMs?: number;
  /** 0 every onset scattered … 1 only the players' fixed tendencies (default 0.6). */
  readonly tightness?: number;
  /** Spread of intonation tendencies, cents (default 5). */
  readonly tuningCents?: number;
  /** Slow intonation drift, cents (default 3), partly shared across the section. */
  readonly driftCents?: number;
  readonly vibrato?: { readonly rate?: number; readonly depth?: number; readonly spread?: number };
  /** Part order for divided writing, highest part first (horns: [0, 2, 1, 3]). Default 0…n−1. */
  readonly order?: readonly number[];
  /** Players rendered per QUALITY tier (decisions are made for all of them regardless). Default all. */
  readonly physical?: { readonly sketch: number; readonly play: number; readonly render: number };
}

/** One player of a section. Fixed for an identity. */
export interface EnsemblePlayer {
  readonly index: number;
  readonly identity: AcousticIdentity;
  /** Seat, −1 (left) … 1 (right). */
  readonly pan: number;
  /** Onset tendency, ms (+ late). */
  readonly timing: number;
  /** Intonation tendency, cents. */
  readonly tuning: number;
  /** Dynamic response, ≈ 1. */
  readonly dynamics: number;
  readonly vibratoRate: number;
  readonly vibratoDepth: number;
}

/**
 * A section of N players (§8.8, §12.10): each has its own instrument (a `member` of the section's
 * identity), seat, timing, intonation, vibrato and dynamic response, and all of them share the
 * written intention. Not a chorus: every player is a performer you can render alone.
 *
 * Per event: `onsets(seed, ms)` gives each player's delay after the note-on (the earliest is 0, as
 * nothing can be early without lookahead), `assign(notes, parts)` divides a chord. Per sample: `next()`
 * moves vibrato and drift; `cents(i)` is player i's pitch deviation now.
 */
export class Ensemble {
  readonly players: readonly EnsemblePlayer[];
  /** Scales every player's vibrato depth (expression). */
  vibrato = 1;
  private readonly sr: number;
  private readonly order: Int32Array;
  private readonly sortBuf: Int32Array;
  private readonly phase: Float64Array;
  private readonly now: Float64Array;
  private readonly drift: OrganicModulator[];
  private readonly vib: OrganicModulator[];
  private readonly timingMs: number; private readonly tight: number; private readonly driftCents: number;
  private readonly physical: { readonly sketch: number; readonly play: number; readonly render: number };
  private readonly v = new Variation();

  constructor(sampleRate: number, identity: AcousticIdentity, o: EnsembleOptions) {
    const n = Math.max(1, Math.min(64, Math.floor(o.players)));
    this.sr = sampleRate;
    this.timingMs = Math.max(0, o.timingMs ?? 12);
    this.tight = Math.max(0, Math.min(1, o.tightness ?? 0.6));
    this.driftCents = Math.max(0, o.driftCents ?? 3);
    const tune = Math.max(0, o.tuningCents ?? 5);
    const vr = o.vibrato?.rate ?? 5.5; const vd = o.vibrato?.depth ?? 12; const vs = o.vibrato?.spread ?? 0.15;
    const players: EnsemblePlayer[] = [];
    for (let i = 0; i < n; i++) {
      const id = identity.member(i, o.kinship ?? 0.6);
      players.push({
        index: i, identity: id,
        pan: n === 1 ? 0 : -0.8 + (1.6 * i) / (n - 1) + id.spread('seat', 0, 0.05),
        timing: id.spread('timing', 0, this.timingMs * 0.5),
        tuning: id.spread('tuning', 0, tune),
        dynamics: 1 + id.spread('dynamics', 0, 0.08),
        vibratoRate: vr * (1 + id.spread('vibrato-rate', 0, vs)),
        vibratoDepth: vd * (1 + id.spread('vibrato-depth', 0, vs * 1.5)),
      });
    }
    this.players = players;
    const ord = o.order && o.order.length === n ? o.order : players.map((p) => p.index);
    this.order = Int32Array.from(ord.map((x) => Math.max(0, Math.min(n - 1, Math.floor(x)))));
    this.sortBuf = new Int32Array(64);
    this.phase = Float64Array.from(players, (p) => p.identity.unit('vibrato-phase'));
    this.now = new Float64Array(n);
    this.drift = players.map((p) => new OrganicModulator(sampleRate, { seed: p.identity.hash('drift'), rate: 0.4, octaves: 2, shared: 0.5, sharedSeed: identity.hash('section-drift') }));
    this.vib = players.map((p) => new OrganicModulator(sampleRate, { seed: p.identity.hash('vibrato'), rate: 2, octaves: 2 }));
    this.physical = o.physical ?? { sketch: n, play: n, render: n };
  }

  get size(): number { return this.players.length; }

  /** Players rendered at this tier (the first k, in seat order). Decisions never depend on it. */
  rendered(tier: QualityTier): number { return Math.max(1, Math.min(this.size, Math.floor(qualityDetail(tier, this.physical)))); }

  /** Each player's onset delay for the event with this seed, ms ≥ 0 (earliest 0). */
  onsets(seed: number, into: Float64Array): void {
    const n = this.size; let min = Infinity;
    const scatter = (1 - this.tight) * this.timingMs * 0.5;
    for (let i = 0; i < n; i++) {
      const t = this.players[i]!.timing + scatter * this.v.set(hash32(seed, i)).normal('stroke');
      into[i] = t; if (t < min) min = t;
    }
    for (let i = 0; i < n; i++) into[i] = Math.min(4 * this.timingMs + 1, into[i]! - min);
  }

  /**
   * Divide a chord: `into[player]` = index into `notes` that player plays. Highest note to the first
   * part in `order`; with fewer notes than players, adjacent parts double (a 2-note chord on 4 horns:
   * 1st and 3rd play the top note); with more notes than players, the lowest notes are left for the
   * device to report `limited`.
   */
  assign(notes: ArrayLike<number>, into: Int32Array): void {
    const m = Math.min(notes.length, this.sortBuf.length); const n = this.size;
    if (m === 0) { into.fill(-1, 0, n); return; }
    const s = this.sortBuf;
    for (let i = 0; i < m; i++) {
      let j = i;
      while (j > 0 && notes[s[j - 1]!]! < notes[i]!) { s[j] = s[j - 1]!; j--; }
      s[j] = i;
    }
    for (let k = 0; k < n; k++) {
      const part = m >= n ? k : Math.floor((k * m) / n);
      into[this.order[k]!] = s[part]!;
    }
  }

  /** Advance every player's vibrato and drift by one sample. */
  next(): void {
    const sr = this.sr;
    for (let i = 0; i < this.size; i++) {
      const p = this.players[i]!;
      const wob = this.vib[i]!.next();
      let ph = this.phase[i]! + (p.vibratoRate * (1 + 0.06 * wob)) / sr;
      if (ph >= 1) ph -= 1;
      this.phase[i] = ph;
      const vib = Math.sin(2 * Math.PI * ph) * p.vibratoDepth * (0.8 + 0.2 * wob) * this.vibrato;
      this.now[i] = p.tuning + this.drift[i]!.next() * this.driftCents + vib;
    }
  }

  /** Player i's pitch deviation now, cents (tuning + drift + vibrato). */
  cents(i: number): number { return this.now[i] ?? 0; }
}

function clamp01(x: number): number { return Number.isFinite(x) ? (x < 0 ? 0 : x > 1 ? 1 : x) : 0; }
