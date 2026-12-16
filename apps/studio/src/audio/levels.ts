/**
 * Level windows: what each stage of each chain actually put out over a stretch of time.
 *
 * The mixer's meters are post-fader and reset every ~21 ms, which is right for a person watching a strip but not
 * for an agent asking "why is track 3 silent?". A window, opened by the studio, collects for its whole length:
 * the peak each module's output reached (instrument, then each effect), each chain's input (returns and the
 * master chain) and pre-fader output, the post-fader strip and master peaks, and how many notes reached each
 * instrument. `diagnose` turns that into a sentence that says where the sound stops.
 */

/** Below this a stage counts as silent (dBFS). */
export const SILENT_DB = -80;
/** A stage that takes this much or more off its input is where the sound was lost. */
export const LOST_DB = 30;
/** A stage that takes this much off its input is worth mentioning. */
export const CUT_DB = 12;
/** A strip quieter than this after its fader is too quiet to hear in a mix. */
export const QUIET_DB = -40;

export function peakOf(pcm: Float32Array): number {
  let p = 0;
  for (let i = 0; i < pcm.length; i++) { const x = Math.abs(pcm[i]!); if (x > p) p = x; }
  return p;
}

/** A linear peak in dBFS, rounded to 0.1 dB; null for silence. */
export function toDb(peak: number): number | null {
  if (!(peak > 0)) return null;
  const db = 20 * Math.log10(peak);
  return db < SILENT_DB ? null : Math.round(db * 10) / 10;
}

export class LevelWindow {
  /** Peak of each module's output, by `chain:slot` (slot 0 = instrument, 1.. = effects). */
  readonly stages = new Map<string, number>();
  /** Peak of each bus chain's input (a return's send sum, the master chain's whole mix). */
  readonly inputs = new Map<number, number>();
  /** Peak of each chain's output before its fader. */
  readonly outputs = new Map<number, number>();
  /** Post-fader peak of each mixer strip, from the mixer's meters. */
  readonly strips: number[] = [];
  readonly master: [number, number] = [0, 0];
  /** Note-ons that reached each track's instrument. */
  readonly notes = new Map<number, number>();
  /** Meter reports from the mixer: zero means the audio engine is not running. */
  ticks = 0;
  /**
   * Set when the listening time is over. The chain taps see blocks rendered ahead of playback, and the strip meters
   * see them a horizon plus the output latency later, so the meters keep collecting for that long after this.
   */
  chainsDone = false;

  stage(chain: number, slot: number, pcm: Float32Array): void {
    if (this.chainsDone) return;
    const k = `${chain}:${slot}`;
    this.stages.set(k, Math.max(this.stages.get(k) ?? 0, peakOf(pcm)));
  }
  input(chain: number, pcm: Float32Array): void { if (!this.chainsDone) this.inputs.set(chain, Math.max(this.inputs.get(chain) ?? 0, peakOf(pcm))); }
  output(chain: number, pcm: Float32Array): void { if (!this.chainsDone) this.outputs.set(chain, Math.max(this.outputs.get(chain) ?? 0, peakOf(pcm))); }
  noteOns(track: number, n: number): void { if (n > 0 && !this.chainsDone) this.notes.set(track, (this.notes.get(track) ?? 0) + n); }
  meters(peaks: readonly number[], master: readonly [number, number]): void {
    this.ticks++;
    peaks.forEach((p, i) => { this.strips[i] = Math.max(this.strips[i] ?? 0, p); });
    this.master[0] = Math.max(this.master[0], master[0]);
    this.master[1] = Math.max(this.master[1], master[1]);
  }
}

/** One stage of a chain as the diagnosis sees it. `db` null = silent; `running` false = not processing. */
export interface StageLevel {
  readonly chain: number;
  readonly title: string;
  readonly db: number | null;
  readonly bypassed?: boolean;
  readonly running: boolean;
  readonly status?: string;
}

export interface ChainLevels {
  /** Notes that reached the instrument (tracks only). */
  readonly notes?: number;
  /** The chain's input (buses only). */
  readonly input_db?: number | null;
  /** chain 0 = the instrument (tracks), then the effects. */
  readonly stages: readonly StageLevel[];
  readonly pre_fader_db: number | null;
  readonly post_fader_db: number | null;
  /** Why the fader stage might be closed: mute, another track's solo, a very low volume. */
  readonly fader?: { readonly mute: boolean; readonly soloedElsewhere: boolean; readonly volume_db: number };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fmt = (db: number | null) => (db === null ? 'silence' : `${db > 0 ? '+' : ''}${db} dB`);

/**
 * Where the sound of one chain stops, in words; null when it reaches the fader and comes out.
 * Reads the stages in signal order and names the first one that turns sound into (near) silence.
 */
export function diagnose(c: ChainLevels, isTrack: boolean): string | null {
  let level: number | null;
  let from = 'its input';
  const effects = isTrack ? c.stages.slice(1) : c.stages;
  if (isTrack) {
    const inst = c.stages[0];
    if (!inst) return 'no instrument: add one with add_module';
    if (!inst.running) return `the instrument (${inst.title}) is not running (${inst.status ?? 'stopped'}): module_health recover restarts it and checks it renders (module_health check shows why it stopped)`;
    if (inst.db === null) {
      return (c.notes ?? 0) === 0
        ? 'no notes reached the instrument and it made no sound: launch a clip with notes and start the transport, or measure with audition'
        : `${plural(c.notes ?? 0, 'note')} reached ${inst.title} but it put out silence: check its own settings (level, envelope attack/sustain, oscillator or sample, its own filter cutoff)`;
    }
    if ((c.notes ?? 0) > 0 && inst.db < QUIET_DB) {
      return `${plural(c.notes ?? 0, 'note')} reached ${inst.title} but it put out only ${fmt(inst.db)}, too quiet to hear: check its own settings (its filter cutoff, envelope, level, oscillator or sample) with describe_module`;
    }
    level = inst.db;
    from = inst.title;
  } else {
    level = c.input_db ?? null;
    if (level === null) return null; // nothing was sent here: not a fault
  }
  const notes: string[] = [];
  let worst: { s: StageLevel; drop: number; in: number | null } | null = null;
  for (const s of effects) {
    if (s.bypassed) continue;
    if (!s.running) { notes.push(`${s.title} (chain ${s.chain}) is ${s.status ?? 'stopped'} and skipped: the sound goes around it unprocessed (module_health recover)`); continue; }
    if (s.db === null) return `lost at chain ${s.chain} (${s.title}): ${fmt(level)} in from ${from}, silence out: check its settings (filter cutoff and type, mix, gain, threshold) with describe_module`;
    const drop = (level ?? 0) - s.db;
    if (drop >= LOST_DB) return `lost at chain ${s.chain} (${s.title}): ${fmt(level)} in, ${fmt(s.db)} out (${Math.round(drop)} dB down): check its settings (filter cutoff and type, mix, gain) with describe_module`;
    if (drop >= CUT_DB) notes.push(`${s.title} (chain ${s.chain}) takes ${Math.round(drop)} dB off`);
    if (drop >= CUT_DB && (!worst || drop > worst.drop)) worst = { s, drop, in: level };
    level = s.db;
    from = s.title;
  }
  if (c.pre_fader_db !== null && c.post_fader_db === null) {
    // Only with a cause in hand: the strip meters run behind the chain, so a late or short sound can miss them.
    const f = c.fader;
    const why = f?.mute ? 'it is muted' : f?.soloedElsewhere ? 'another track is soloed' : f && f.volume_db <= -60 ? `its volume is ${f.volume_db} dB` : null;
    if (why) return `the chain makes sound (${fmt(c.pre_fader_db)} before the fader) but none comes out of the strip: ${why}`;
  }
  if (c.post_fader_db !== null && c.post_fader_db > 0) notes.push(`peaks at ${fmt(c.post_fader_db)} after the fader: it clips, turn it down`);
  else if (c.post_fader_db !== null && c.post_fader_db < QUIET_DB) {
    // Too quiet to hear in a mix: name the module that took the most off, if one did.
    if (worst) return `too quiet to hear (${fmt(c.post_fader_db)} after the fader), mostly because of chain ${worst.s.chain} (${worst.s.title}): ${fmt(worst.in)} in, ${fmt(worst.s.db)} out (${Math.round(worst.drop)} dB down): check its settings (filter cutoff and type, mix, gain) with describe_module`;
    notes.push(`very quiet after the fader (${fmt(c.post_fader_db)}): raise the instrument's level or the track volume`);
  }
  return notes.length ? notes.join('; ') : null;
}
