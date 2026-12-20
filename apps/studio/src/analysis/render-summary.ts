import { isTrackChain, MASTER_CHAIN, type Brief } from '@wubl/engine';
import { loudness, masking, maskingInTime, segments, spectrum, stereo, stereoBands, stereoByStem, type BandStereo, type Loudness, type Masking, type MaskingInTime, type Spectrum, type StemImage, type Stereo } from './audio.ts';
import { assess, type AssessInput, type Assessment } from './judge.ts';

/** Only the audio and context needed by the analyser. The song and its module states stay in the studio. */
export interface SummaryInput {
  readonly id: string;
  readonly label: string;
  readonly sampleRate: number;
  /** Interleaved stereo. */
  readonly master: Float32Array;
  readonly stems: readonly { chain: number; name: string; pcm: Float32Array; bus: boolean }[];
  /** Frame of each bar line from the start, and the end (bars + 1 entries). */
  readonly bars: readonly number[];
  /** The song bar the render starts on (1 for scenes and clips). */
  readonly firstBar: number;
  readonly ms: number;
  /** A loop, scene or clip: material that repeats by construction. */
  readonly loop: boolean;
  /** Tracks whose module was stopped or still loading when this rendered: their stems are silence, not music. */
  readonly notRunning: readonly string[];
  readonly brief?: Brief;
}

/** The numbers the pane shows and the tools start from. */
export interface Summary {
  readonly id: string;
  readonly label: string;
  readonly seconds: number;
  readonly loudness: Loudness;
  readonly stereo: Stereo;
  readonly spectrum: Spectrum;
  readonly perBar: readonly { bar: number; lufs: number | null; peak_dbfs: number | null }[];
  readonly stems: readonly { chain: number; name: string; lufs: number | null; peak_dbfs: number | null; spectrum: Spectrum }[];
  readonly masking: readonly Masking[];
  /** Width, correlation and mono loss per band of the master, and how much each band weighs. */
  readonly stereoBands: readonly BandStereo[];
  /** Which tracks make the stereo image: each one's width and share of the side and mid energy. */
  readonly image: readonly StemImage[];
  /** Clashes read over time: simultaneous activity, level gap, attacks together, how much is at stake. */
  readonly maskingInTime: readonly MaskingInTime[];
  /** Tracks that should sound here but whose module was not running when this rendered (their stems are silence). */
  readonly notRunning: readonly string[];
  /** Measurements with their reliability, and readings of them in context (the brief, a profile, your targets). */
  readonly assessment: Assessment;
  /** What the assessment was made from, less the brief: re-read it when the brief or targets change. */
  readonly assessInput: Omit<AssessInput, 'brief'>;
  readonly renderMs: number;
}

const r2 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);

export function summariseFresh(r: SummaryInput): Summary {
  const sr = r.sampleRate;
  const L = loudness(r.master, sr);
  const st = stereo(r.master);
  const sp = spectrum(r.master, sr);
  const perBar = segments(r.master, sr, r.bars).map((s, i) => ({ bar: r.firstBar + i, lufs: r2(s.lufs), peak_dbfs: r2(s.peak_dbfs) }));
  const stems = r.stems.map((s) => {
    const l = loudness(s.pcm, sr);
    return { chain: s.chain, name: s.name, lufs: l.integrated_lufs, peak_dbfs: l.sample_peak_dbfs, spectrum: spectrum(s.pcm, sr) };
  });
  const audible = r.stems.filter((s, i) => stems[i]!.lufs !== null && s.chain !== MASTER_CHAIN);
  const named = audible.map(({ chain, name, pcm, bus }) => ({ name: isTrackChain(chain) ? `${chain + 1} ${name}` : name, pcm, bus }));
  const mask = masking(named, sr, r.bars);
  const seconds = r.master.length / 2 / sr;
  const input: Omit<AssessInput, 'brief'> = { loudness: L, stereo: st, spectrum: sp, masking: mask, seconds, bars: r.bars.length - 1, perBarLufs: perBar.map((b) => b.lufs), loop: r.loop };
  return {
    id: r.id, label: r.label, seconds: Math.round(seconds * 100) / 100, loudness: L, stereo: st, spectrum: sp, perBar, stems,
    masking: mask,
    stereoBands: stereoBands(r.master, sr),
    image: stereoByStem(named.filter((s) => !s.bus)),
    maskingInTime: maskingInTime(named, sr, r.bars, seconds),
    notRunning: r.notRunning,
    assessment: assess({ ...input, brief: r.brief }), assessInput: input,
    renderMs: r.ms,
  };
}
