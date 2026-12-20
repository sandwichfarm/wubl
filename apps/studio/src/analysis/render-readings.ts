/** Follow-up readings of retained renders. Only the selected audio and its labels cross the worker boundary. */
import type { Brief } from '@wubl/engine';
import { BANDS, chroma, compare, groove, keyOf, loudness, onsets, pitch, segments, spectrum, stereo, stereoBands, stereoByStem, tempoEstimate, widthStory, type Spectrum } from './audio.ts';
import { assess, targetsFrom, type Assessment } from './judge.ts';
import { toMono } from './dsp.ts';

type Bars = { first: number; bounds: readonly number[] };
type Passage = Bars & { loop: boolean; brief?: Brief };
type Section = { name: string; energy?: number; start: number; end: number; other?: number };
type Reading =
  | ({ kind: 'mix' } & Passage)
  | ({ kind: 'dynamics'; sections: readonly Section[] } & Passage)
  | ({ kind: 'spectrum'; of: string } & Bars)
  | { kind: 'stereo'; of: string; names: readonly string[] }
  | { kind: 'groove'; of: string; bpm: number; bars: number; relativeTo?: number }
  | ({ kind: 'stem'; track: number; name: string; bpm: number; loop: boolean } & Bars);

export type ReadingInput = {
  readonly pcm: Float32Array;
  readonly sampleRate: number;
  readonly others?: readonly Float32Array[];
} & (
  | { kind: 'reference'; id: string; name: string | null }
  | { kind: 'compare'; versions: readonly { label: string; id: string }[] }
  | ({ render: string } & Reading)
);

type Input<K extends ReadingInput['kind']> = Extract<ReadingInput, { kind: K }>;

const r1 = (x: number | null | undefined) => (x === null || x === undefined ? null : Math.round(x * 10) / 10);
export const r2 = (x: number | null | undefined) => (x === null || x === undefined ? null : Math.round(x * 100) / 100);

/** The three or four loudest bands, so a summary stays short. */
export function topBands(s: Spectrum, n = 7): Record<string, number> {
  return Object.fromEntries(BANDS.map((b) => [b.name, s.bands[b.name] ?? null]).filter(([, v]) => v !== null).slice(0, n).map(([k, v]) => [k, r1(v as number)!]));
}

/**
 * An assessment as the model reads it: what it was judged against, the measurements too short or too repetitive to
 * read (with why), and the readings, each with a confidence, a stance and its basis.
 */
/** Readings less sure than this are counted, not spelled out: they cost tokens and invite action on a hunch. */
const MIN_CONFIDENCE = 0.2;

export function assessmentOut(a: Assessment): object {
  const c = a.context;
  const caveats = Object.fromEntries(a.measured.filter((m) => m.caveat && m.value !== null).map((m) => [m.id, `${m.reliability < 0.5 ? 'not read: ' : ''}${m.caveat}`]));
  return {
    judged_against: c.of === 'mix' ? `${c.against.name} (${c.against.from})` : `nothing: ${c.of === 'stem' ? 'one stem' : 'a reference recording'} is not judged against mix norms`,
    passage: `${c.seconds} s${c.bars ? `, ${c.bars} bars` : ''}${c.repeating ? `, repeating (${c.repeating_why})` : ''}`,
    ...(Object.keys(c.intent.wants).length || Object.keys(c.intent.avoids).length ? { brief_intent: { ...(Object.keys(c.intent.wants).length ? { wants: Object.keys(c.intent.wants) } : {}), ...(Object.keys(c.intent.avoids).length ? { avoids: Object.keys(c.intent.avoids) } : {}) } } : {}),
    ...(Object.keys(caveats).length ? { caveats } : {}),
    readings: a.readings.filter((r) => r.confidence >= MIN_CONFIDENCE).map((r) => ({ says: r.text, confidence: r.confidence, stance: r.stance, basis: r.basis })),
    ...(a.readings.some((r) => r.confidence < MIN_CONFIDENCE) ? { unsure: a.readings.filter((r) => r.confidence < MIN_CONFIDENCE).length } : {}),
  };
}

function reference({ pcm, sampleRate: sr, id, name }: Input<'reference'>) {
  const mono = toMono(pcm);
  const ons = onsets(pcm, sr);
  const L = loudness(pcm, sr), st = stereo(pcm), sp = spectrum(pcm, sr);
  const k = keyOf(chroma(mono, sr));
  const f0 = pitch(mono, sr);
  const tempo = tempoEstimate(ons, sr);
  return {
    sample: id, name, seconds: r2(pcm.length / 2 / sr),
    loudness: L, stereo: st, spectrum: { ...sp, bands: topBands(sp) },
    tempo_bpm: tempo?.bpm ?? null, tempo_confidence: tempo?.confidence ?? null, onsets: ons.length, key: k.key, key_confidence: r2(k.confidence),
    pitch: f0.confidence > 0.6 ? f0 : null,
    assessment: assessmentOut(assess({ loudness: L, stereo: st, spectrum: sp, seconds: pcm.length / 2 / sr, of: 'reference' })),
    as_targets: targetsFrom(name ?? id, { loudness: L, stereo: st, spectrum: sp }),
    note: 'to judge the mix against this recording, brief action targets with from_sample',
  };
}

function levels(i: Input<'mix' | 'dynamics'>) {
  const { render, pcm, sampleRate: sr, bounds, first, brief, loop } = i;
  const L = loudness(pcm, sr);
  const pb = segments(pcm, sr, bounds).map((s, j) => ({ bar: first + j, lufs: r1(s.lufs), peak_dbfs: r1(s.peak_dbfs) }));
  const base = { loudness: L, seconds: pcm.length / 2 / sr, bars: pb.length, perBarLufs: pb.map(b => b.lufs), loop, brief };
  if (i.kind === 'mix') {
    const st = stereo(pcm), sp = spectrum(pcm, sr);
    const asm = assess({ ...base, stereo: st, spectrum: sp });
    return { render, bars: `${first}–${first + bounds.length - 2}`, loudness: L, stereo: st, spectrum: sp, per_bar: pb, assessment: assessmentOut(asm) };
  }
  const sections = i.sections.map(s => {
    const audio = s.other === undefined ? pcm.subarray(s.start, s.end) : i.others![s.other]!;
    const l = loudness(audio, sr);
    return { section: s.name, lufs: l.integrated_lufs, short_term_max_lufs: l.short_term_max_lufs, crest_db: l.crest_db, ...(s.energy !== undefined ? { intended_energy: s.energy } : {}) };
  });
  return { render, loudness: L, per_bar: pb, ...(sections.length ? { sections } : {}), assessment: assessmentOut(assess(base)) };
}

function frequency({ render, pcm, sampleRate: sr, bounds, first, of }: Input<'spectrum'>) {
  const sp = spectrum(pcm, sr);
  const perBar = segments(pcm, sr, bounds).map((s, i) => ({
    bar: first + i, bands: Object.fromEntries(Object.entries(s.bands).map(([k, v]) => [k, r1(v)])),
  }));
  return { render, of, ...sp, per_bar: perBar.length <= 16 ? perBar : undefined };
}

function imageOf({ render, pcm, sampleRate: sr, names, of, others = [] }: Input<'stereo'>) {
  const st = stereo(pcm), bands = stereoBands(pcm, sr);
  const image = stereoByStem(names.map((name, i) => ({ name, pcm: others[i]! })));
  return {
    render, of, full_band: st,
    by_band: bands, ...(image.length ? { by_track: image } : {}), reading: widthStory(st.width, bands, image),
    how_to_read: 'width = side over mid energy (0 mono); correlation −1..1 (below 0 cancels in mono); mono_loss_db: level lost folding to mono (0 mono, about −3 uncorrelated, much lower: cancellation); share_db: how much that band weighs in the full-band numbers. by_track: who makes the side energy (side_share) and who holds the centre (mid_share).',
  };
}

function timing({ render, pcm, sampleRate: sr, bpm, bars, of, relativeTo, others }: Input<'groove'>) {
  const ons = onsets(pcm, sr);
  const result = { render, of, bpm, ...groove(ons, sr, bpm, 0, bars) };
  if (relativeTo === undefined) return result;
  const ref = onsets(others![0]!, sr);
  const window = sr * 0.06;
  const d: number[] = [];
  for (const o of ons) {
    let best = Infinity;
    for (const q of ref) {
      const x = o.frame - q.frame;
      if (Math.abs(x) < Math.abs(best)) best = x;
    }
    if (Math.abs(best) <= window) d.push((best / sr) * 1000);
  }
  const mean = d.length ? d.reduce((x, y) => x + y, 0) / d.length : null;
  const note = mean === null ? 'no onsets land near the other track\'s' : `${Math.abs(mean) < 3 ? 'tight with' : mean > 0 ? 'behind' : 'ahead of'} track ${relativeTo} by ${Math.abs(Math.round(mean * 10) / 10)} ms on average`;
  return { ...result, relative: { to_track: relativeTo, together: d.length, of: ons.length, mean_offset_ms: r1(mean), note } };
}

function stem({ render, track, name, pcm, sampleRate: sr, bpm, bounds, first, loop }: Input<'stem'>) {
  const L = loudness(pcm, sr), st = stereo(pcm), sp = spectrum(pcm, sr);
  const g = groove(onsets(pcm, sr), sr, bpm, 0, bounds.length - 1);
  const asm = assess({ loudness: L, stereo: st, spectrum: sp, seconds: pcm.length / 2 / sr, bars: bounds.length - 1, loop, of: 'stem' });
  return {
    render, track, name, loudness: L, stereo: st, spectrum: sp, groove: g,
    per_bar: segments(pcm, sr, bounds).map((x, i) => ({ bar: first + i, lufs: r1(x.lufs) })), assessment: assessmentOut(asm),
  };
}

function comparison({ pcm, sampleRate: sr, others = [], versions }: Input<'compare'>) {
  const audio = [pcm, ...others];
  const list = versions.map((v, i) => ({ ...v, master: audio[i]! }));
  const first = list[0]!;
  const rows = list.map((r) => {
    const L = loudness(r.master, sr), st = stereo(r.master), sp = spectrum(r.master, sr);
    return { name: r.label, render: r.id, lufs: L.integrated_lufs, true_peak_dbtp: L.true_peak_dbtp, crest_db: L.crest_db, width: st.width, bands_db: topBands(sp) };
  });
  const vs = list.slice(1).map((r) => {
    const n = Math.min(first.master.length, r.master.length);
    const c = compare(first.master.subarray(0, n), r.master.subarray(0, n), sr);
    const big = Object.entries(c.bands_delta_db).filter(([, v]) => v !== null && Math.abs(v) >= 1.5).map(([k, v]) => `${v! > 0 ? '+' : ''}${r1(v)} dB ${k}`);
    return {
      name: r.label, against: first.label, gain_match_db: r1(c.gain_match_db), bands_delta_db: Object.fromEntries(Object.entries(c.bands_delta_db).map(([k, v]) => [k, r1(v)])),
      crest_delta_db: r1(c.crest_delta_db), width_delta: r2(c.width_delta), difference_db: r1(c.difference_db),
      summary: `${r.label} vs ${first.label}: ${c.gain_match_db === null ? 'silent' : `${Math.abs(c.gain_match_db) < 0.5 ? 'about as loud' : c.gain_match_db > 0 ? `${r1(c.gain_match_db)} dB quieter` : `${r1(-c.gain_match_db)} dB louder`}`}${big.length ? `; at matched loudness ${big.join(', ')}` : '; at matched loudness the balance is about the same'}`,
    };
  });
  return { versions: rows, versus: vs };
}

export function readAudio(i: ReadingInput): object {
  switch (i.kind) {
    case 'reference': return reference(i);
    case 'mix':
    case 'dynamics': return levels(i);
    case 'spectrum': return frequency(i);
    case 'stereo': return imageOf(i);
    case 'groove': return timing(i);
    case 'stem': return stem(i);
    case 'compare': return comparison(i);
  }
}
