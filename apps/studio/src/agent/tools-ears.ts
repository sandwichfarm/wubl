/**
 * The agent's ears and musical sense. render_preview renders a stretch of the song (with stems) and measures it;
 * analyse_audio looks closer at a render (spectrum, masking, groove, dynamics, a stem) or at a stored sample used
 * as a reference; compare_audio sets renders or saved variants side by side at matched loudness; analyse_music
 * reads the notes (key, chords, ranges, density, repetition, observations). A render can come back as a
 * spectrogram picture (for models that see) or a WAV (for models that hear).
 */
import { isTrackChain, meterMap, SCENES, contextOf, MAX_TRACKS, withoutContext, type Project } from '@wubl/engine';
import { encodeWav } from '@wubl/engine';
import type { Store } from '../state.svelte.ts';
import { compare, groove, tempoEstimate, keyOf, chroma, loudness, onsets, pitch, segments, spectrum, stereo, stereoBands, stereoByStem, widthStory, BANDS, type MaskingInTime, type Spectrum } from '../analysis/audio.ts';
import { assess, targetsFrom, type Assessment } from '../analysis/judge.ts';
import { toMono } from '../analysis/dsp.ts';
import { spectrogramPng, toBase64 } from '../analysis/png.ts';
import { analyseMusic } from '../music/diagnose.ts';
import { getRender, render, summarise, type Range, type Render } from '../ears.ts';
import { getSample } from '../samples.ts';
import { attach, intIn, numIn, obj, oneOf, opt, str, ToolError, track0, type AgentTool, type Media } from './args.ts';
import { resolveSample } from './tools-audio.ts';
import { noteName } from '../music/theory.ts';

const inTimeOut = (m: MaskingInTime, first: number) => ({
  pair: `${m.a} / ${m.b}`, band: m.band, kind: m.kind, louder: m.louder, quieter: m.quieter, simultaneous: m.simultaneous, gap_db: m.gap_db,
  attacks_together: m.attacks_together, at_stake: m.at_stake, perceptual: m.perceptual, confidence: m.confidence, bars: runs(m.segments.map((i) => first + i)), why: m.why,
});

const enumOf = (xs: readonly string[]) => ({ type: 'string', enum: xs });
const ATTACH = ['spectrogram', 'audio'] as const;
const RANGE = {
  type: 'object',
  description: 'What to render: { bars: [from, to] } of the timeline (inclusive), { section: name }, { scene: n, bars? }, { clip: { track, slot } } or { loop: true }. A scene runs for its longest clip unless bars sets a count on the scene grid. Default: the timeline loop if it is on, else the whole song (up to 32 bars), else the selected scene.',
  properties: {
    bars: { anyOf: [
      { type: 'array', items: { type: 'integer', minimum: 1, maximum: 4096 }, minItems: 2, maxItems: 2 },
      { type: 'integer', minimum: 1, maximum: 64 },
    ] }, section: { type: 'string' },
    scene: { type: 'integer', minimum: 1, maximum: SCENES }, clip: { type: 'object', properties: { track: { type: 'integer' }, slot: { type: 'integer' } }, required: ['track', 'slot'] }, loop: { type: 'boolean' },
  },
  additionalProperties: false,
};

const r1 = (x: number | null | undefined) => (x === null || x === undefined ? null : Math.round(x * 10) / 10);
const r2 = (x: number | null | undefined) => (x === null || x === undefined ? null : Math.round(x * 100) / 100);

/** A range from the agent's words. */
export function rangeOf(store: Store, v: unknown): Range {
  if (v === undefined || v === null) {
    const a = store.arrangement;
    if (a.loop.on && a.loop.endTick > a.loop.startTick) return { kind: 'loop' };
    const end = a.lanes.reduce((m, l) => Math.max(m, ...l.map((r) => r.startTick + r.lengthTicks)), 0);
    if (end > 0) return { kind: 'bars', from: 1, to: Math.min(32, Math.ceil(meterMap(store.project.arrangement?.meter).bar(end)) - 1) };
    return { kind: 'scene', row: store.scene };
  }
  if (typeof v !== 'object' || Array.isArray(v)) throw new ToolError('range must be an object: { bars: [from, to] } | { section } | { scene } | { clip: { track, slot } } | { loop: true }');
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => o[k] !== undefined && !(k === 'bars' && o.scene !== undefined));
  if (keys.length !== 1) throw new ToolError('range takes exactly one of bars, section, scene, clip, loop');
  if (o.bars !== undefined && o.scene === undefined) {
    if (!Array.isArray(o.bars) || o.bars.length !== 2) throw new ToolError('range.bars is [from, to]');
    const from = intIn(o.bars[0], 1, 4096, 'range.bars[0]'), to = intIn(o.bars[1], from, 4096, 'range.bars[1]');
    return { kind: 'bars', from, to };
  }
  if (o.section !== undefined) return { kind: 'section', name: str(o.section, 'range.section', 40) };
  if (o.scene !== undefined) return { kind: 'scene', row: intIn(o.scene, 1, SCENES, 'range.scene') - 1, ...(o.bars !== undefined ? { bars: intIn(o.bars, 1, 64, 'range.bars') } : {}) };
  if (o.clip !== undefined) {
    const c = o.clip as Record<string, unknown>;
    return { kind: 'clip', track: track0(c?.track), slot: intIn(c?.slot, 1, SCENES, 'range.clip.slot') - 1 };
  }
  if (o.loop === true) return { kind: 'loop' };
  throw new ToolError('range takes exactly one of bars, section, scene, clip, loop');
}

/** The three or four loudest bands, so a summary stays short. */
function topBands(s: Spectrum, n = 7): Record<string, number> {
  return Object.fromEntries(BANDS.map((b) => [b.name, s.bands[b.name] ?? null]).filter(([, v]) => v !== null).slice(0, n).map(([k, v]) => [k, r1(v as number)!]));
}

/** Bar numbers in runs: [1,2,3,7] → "1–3, 7". */
export function runs(xs: readonly number[]): string {
  const out: string[] = [];
  let i = 0;
  while (i < xs.length) {
    let j = i;
    while (j + 1 < xs.length && xs[j + 1] === xs[j]! + 1) j++;
    out.push(i === j ? `${xs[i]}` : `${xs[i]}–${xs[j]}`);
    i = j + 1;
  }
  return out.join(', ');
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

/** Spectrogram (with bar lines) and / or a 16-bit WAV of a render, as media for the model. */
async function mediaFor(r: Render, want: readonly string[]): Promise<Media[]> {
  const out: Media[] = [];
  if (want.includes('spectrogram')) {
    const png = await spectrogramPng(r.master, r.sampleRate, { marks: r.bars.slice(0, -1).map((f, i) => ({ frame: f, label: String(r.firstBar + i) })) });
    out.push({ type: 'image', mime: 'image/png', data: toBase64(png), caption: `spectrogram of ${r.label} (time across, 30 Hz–16 kHz up, log scale; lines at bar starts)` });
  }
  if (want.includes('audio')) {
    // Mono at a quarter of the rate keeps a minute under 3 MB of base64; good enough to judge, not to master.
    const mono = toMono(r.master);
    const step = 3;
    const small = new Float32Array(Math.floor(mono.length / step) * 2);
    for (let i = 0, j = 0; j < small.length; i += step, j += 2) {
      let s = 0;
      for (let k = 0; k < step; k++) s += mono[i + k] ?? 0;
      small[j] = small[j + 1] = s / step;
    }
    const wav = encodeWav(small, Math.round(r.sampleRate / step), 's16');
    out.push({ type: 'audio', mime: 'audio/wav', data: toBase64(wav), caption: `audio of ${r.label} (${Math.round(r.sampleRate / step)} Hz)` });
  }
  return out;
}

function stemOf(r: Render, track: unknown) {
  const t = track0(track);
  const s = r.stems.find((x) => x.chain === t);
  if (!s) throw new ToolError(`render ${r.id} has no stem for track ${t + 1} (it has ${r.stems.filter((x) => isTrackChain(x.chain)).map((x) => x.chain + 1).join(', ') || 'none'})`);
  return s;
}

function renderOf(v: unknown): Render {
  const id = opt(v, (x) => str(x, 'render', 40));
  const r = getRender(id);
  if (!r) throw new ToolError(id ? `no render "${id}" (the last few are kept): call render_preview` : 'nothing rendered yet: call render_preview first');
  return r;
}

/** A segment of a render, by song bars. */
function slice(r: Render, bars: unknown): { pcm: Float32Array; first: number; bounds: number[]; offset: number } {
  if (bars === undefined) return { pcm: r.master, first: r.firstBar, bounds: [...r.bars], offset: 0 };
  if (!Array.isArray(bars) || bars.length !== 2) throw new ToolError('bars is [from, to]');
  const a = intIn(bars[0], r.firstBar, r.firstBar + r.bars.length - 2, 'bars[0]') - r.firstBar;
  const b = intIn(bars[1], a + r.firstBar, r.firstBar + r.bars.length - 2, 'bars[1]') - r.firstBar;
  const f0 = r.bars[a]!, f1 = r.bars[b + 1]!;
  return { pcm: r.master.subarray(f0 * 2, f1 * 2), first: r.firstBar + a, bounds: r.bars.slice(a, b + 2).map((f) => f - f0), offset: f0 * 2 };
}

function drumKinds(store: Store): Set<string> {
  const out = new Set<string>(['drums']);
  for (const t of store.project.tracks) if (t.instrument && store.studio.helloOfKind(t.instrument.kind)?.voices?.length) out.add(t.instrument.kind);
  return out;
}

/** Render each saved variant (and now) over the same range: the project is swapped in, rendered, and put back. */
async function renderVariants(store: Store, names: readonly string[], withNow: boolean, range: Range): Promise<Render[]> {
  const original = store.project;
  const variants = contextOf(original).variants ?? [];
  const picked = names.map((n) => {
    const v = variants.find((x) => x.name.toLowerCase() === n.toLowerCase());
    if (!v) throw new ToolError(`no variant "${n}"${variants.length ? `: there are ${variants.map((x) => x.name).join(', ')}` : ': save one with variant save'}`);
    return v;
  });
  const out: Render[] = [];
  if (withNow) out.push(await render(store, range, { label: 'now', stems: false }));
  try {
    for (const v of picked) {
      const p: Project = { ...withoutContext(v.project), ...(original.context ? { context: original.context } : {}) };
      store.swapProject(() => p, { history: false });
      out.push(await render(store, range, { label: v.name, stems: false }));
    }
  } finally {
    if (store.project !== original) {
      store.swapProject(() => original, { history: false });
    }
  }
  return out;
}

/**
 * LI-001 §13.2: when a module reported infeasible passages or technical limits while this rendered, say so (the
 * first few per track, by bar and beat), so the agent hears them as decisions, not as the music. Nothing otherwise.
 */
export function performanceNote(r: Pick<Render, 'performance'>): { performance?: unknown; performance_note?: string } {
  const hit = r.performance.filter((m) => m.summary.infeasible + m.summary.limited > 0);
  if (!hit.length) return {};
  return {
    performance: hit.map((m) => ({
      track: isTrackChain(m.chain) ? m.chain + 1 : m.name, name: m.name, module: m.module,
      infeasible: m.summary.infeasible, limited: m.summary.limited,
      ...(m.summary.adjusted ? { adjusted: m.summary.adjusted } : {}),
      first: m.entries.filter((e) => e.kind === 'infeasible' || e.kind === 'limited').slice(0, 3).map((e) => ({
        kind: e.kind, ...(e.bar !== undefined ? { bar: e.bar, beat: e.beat } : {}), ...(e.note !== undefined ? { note: noteName(e.note) } : {}), detail: e.detail, ...(e.suggestion ? { suggestion: e.suggestion } : {}),
      })),
    })),
    performance_note: 'played as written, but the module reports passages its player could not play (infeasible) or limits that changed the result (limited): check_performance on the track lists them all',
  };
}

export const EARS_TOOLS: readonly AgentTool[] = [
  {
    name: 'render_preview',
    description: 'Listen to the music: render a stretch of the song offline (the real modules and mix; live playback stops while it renders) and measure it. Returns a render id (for analyse_audio and compare_audio), render_cost (render time over the audio\'s length: it grows with tracks and modules; live playback has to do the same work in real time with less slack, so a rising render_cost is the early sign of XRUNs, which module_health check reads) and: master loudness (integrated LUFS, short-term max, loudness range, true peak dBTP, crest), stereo (correlation, width, mono loss), frequency balance by band (dB share of the total: sub 20–60 Hz, bass 60–250, low_mid 250–500, mid 500–2k, high_mid 2–4k, presence 4–6k, air 6–20k), loudness per bar, each track\'s level, the worst frequency clashes between tracks (masking), and an assessment kept apart from the numbers: what it was judged against (the musician\'s targets, a rough genre profile picked from the brief, or a general one), caveats for measurements the passage is too short or too repetitive to support (loudness range over a loop is not read), and readings, each with a confidence 0..1, a stance (technical: true for any style; outside: departs from the targets or profile; warned: the brief warns against it; intended: the brief asks for it; info) and its basis. Readings are hypotheses for your judgement and the musician\'s, not faults to fix: act on technical ones, weigh outside ones against the brief, leave intended ones alone. attach: ["spectrogram"] adds a picture of the sound (look at it: density, space, where energy sits over time); ["audio"] adds a WAV for models that can hear. When a module that reports on performances (describe_module shows reports) played passages its player could not play, or hit a limit such as polyphony, performance lists them by track, bar and beat (the music was still played as written). Use it after every meaningful change: render, judge, refine, render again. Rendering the same music over the same range again reuses the earlier audio and analysis (reused says so; any change to notes, mix, modules or range renders anew; fresh: true forces a new render, e.g. for a module that is meant to be random).',
    inputSchema: obj({ range: RANGE, stems: { type: 'boolean' }, attach: { type: 'array', items: enumOf(ATTACH), maxItems: 2 }, tail_seconds: { type: 'number', minimum: 0, maximum: 10 }, fresh: { type: 'boolean' } }),
    readOnly: true,
    async run(store, a) {
      const range = rangeOf(store, a.range);
      const want = Array.isArray(a.attach) ? a.attach.map((x) => oneOf(x, ATTACH, 'attach')) : [];
      let r: Render;
      try { r = await render(store, range, { stems: a.stems !== false, tail: opt(a.tail_seconds, (v) => numIn(v, 0, 10, 'tail_seconds')) ?? 0, fresh: a.fresh === true }); } catch (e) { throw new ToolError(e instanceof Error ? e.message : String(e)); }
      const s = summarise(r);
      store.ears = s;
      const L = s.loudness;
      const result = {
        render: r.id, label: r.label, seconds: s.seconds, render_ms: s.renderMs, ...(!r.cached && s.seconds > 0 ? { render_cost: Math.round((s.renderMs / (s.seconds * 1000)) * 100) / 100 } : {}), ...(store.studio.xruns > 0 ? { live_xruns: store.studio.xruns, live_note: 'live playback has had XRUNs (gaps) this session: module_health check reads them (which chains, and whether it is one module or the whole studio behind)' } : {}), first_bar: r.firstBar, ...(r.cached ? { reused: 'identical to an earlier render (same music, range and modules): its audio and analysis were reused; fresh: true renders again' } : {}),
        master: {
          lufs: L.integrated_lufs, short_term_max_lufs: L.short_term_max_lufs, range_lu: L.range_lu, true_peak_dbtp: L.true_peak_dbtp, crest_db: L.crest_db,
          correlation: s.stereo.correlation, width: s.stereo.width, mono_loss_db: s.stereo.mono_loss_db,
          bands_db: topBands(s.spectrum), centroid_hz: s.spectrum.centroid_hz,
        },
        lufs_per_bar: s.perBar.map((b) => b.lufs),
        tracks: s.stems.map((t) => ({ track: isTrackChain(t.chain) ? t.chain + 1 : t.name, name: t.name, lufs: t.lufs, peak_dbfs: t.peak_dbfs, centroid_hz: t.spectrum.centroid_hz })),
        stereo: { width_by_band: Object.fromEntries(s.stereoBands.map((b) => [b.band, b.width])), reading: widthStory(s.stereo.width, s.stereoBands, s.image) },
        masking: s.masking.slice(0, 4).map((m) => ({ a: m.a, b: m.b, band: m.band, bars: runs(m.segments.map((i) => r.firstBar + i)), severity: r2(m.severity) })),
        masking_in_time: s.maskingInTime.slice(0, 4).map((m) => inTimeOut(m, r.firstBar)),
        ...(s.notRunning.length ? { not_running: s.notRunning, warning: `these tracks' modules were not running, so their stems are silence, not music: module_health recover, then render again` } : {}),
        ...performanceNote(r),
        assessment: assessmentOut(s.assessment),
      };
      return want.length ? attach(result, await mediaFor(r, want)) : result;
    },
  },
  {
    name: 'analyse_audio',
    description: 'Look closer at a render (render: its id, default the last) or at a stored sample used as a reference (sample: id or name). what: mix (all the master numbers, per bar loudness and bands); spectrum (bands, centroid, rolloff, tilt; of the master or, with track, one stem); stereo (width, correlation and mono loss per band, each band\'s weight, and per track its share of the side and mid energy, so you can see which frequencies and tracks set the image; with track, one stem); masking (every clash between tracks: band and bars, plus in_time: simultaneous activity, level gap, attacks together and a perceptual estimate); groove (onsets of the master or a track\'s stem: timing against the 1/16 grid in ms, swing, onsets per bar; relative_to: another track, to hear whether e.g. the bass sits late on the kick); dynamics (loudness per bar and per section, crest, range; is the chorus louder than the verse?); stem (everything for one track; no mix-balance readings, a stem is not a mix); reference (for a sample: loudness, balance, stereo, tempo, key, pitch, length: the character of a reference recording, and as_targets: ranges measured on it, which brief action targets from_sample stores as the musician\'s targets). mix, dynamics and stem carry an assessment as in render_preview. bars: [from, to] narrows a render. attach as in render_preview.',
    inputSchema: obj({
      what: enumOf(['mix', 'spectrum', 'stereo', 'masking', 'groove', 'dynamics', 'stem', 'reference']), render: { type: 'string' }, sample: { type: 'string' },
      track: { type: 'integer', minimum: 1, maximum: MAX_TRACKS }, relative_to: { type: 'integer', minimum: 1, maximum: MAX_TRACKS }, bars: { type: 'array', items: { type: 'integer' }, minItems: 2, maxItems: 2 },
      attach: { type: 'array', items: enumOf(ATTACH), maxItems: 2 },
    }, ['what']),
    readOnly: true,
    async run(store, a) {
      const what = oneOf(a.what, ['mix', 'spectrum', 'stereo', 'masking', 'groove', 'dynamics', 'stem', 'reference'] as const, 'what');
      if (what === 'reference' || a.sample !== undefined) {
        const id = resolveSample(store, a.sample);
        const pcm = await getSample(id);
        if (!pcm) throw new ToolError('that sample\'s audio is not in this browser');
        const sr = 48000;
        const mono = toMono(pcm);
        const ons = onsets(pcm, sr);
        const L = loudness(pcm, sr), st = stereo(pcm), sp = spectrum(pcm, sr);
        const k = keyOf(chroma(mono, sr));
        const f0 = pitch(mono, sr);
        const tempo = tempoEstimate(ons, sr);
        return {
          sample: id, name: store.audioWork.info(id)?.name ?? null, seconds: r2(pcm.length / 2 / sr),
          loudness: L, stereo: st, spectrum: { ...sp, bands: topBands(sp) },
          tempo_bpm: tempo?.bpm ?? null, tempo_confidence: tempo?.confidence ?? null, onsets: ons.length, key: k.key, key_confidence: r2(k.confidence),
          pitch: f0.confidence > 0.6 ? f0 : null,
          assessment: assessmentOut(assess({ loudness: L, stereo: st, spectrum: sp, seconds: pcm.length / 2 / sr, of: 'reference' })),
          as_targets: targetsFrom(store.audioWork.info(id)?.name ?? id, { loudness: L, stereo: st, spectrum: sp }),
          note: 'to judge the mix against this recording, brief action targets with from_sample',
        };
      }
      const r = renderOf(a.render);
      const sr = r.sampleRate;
      const part = slice(r, a.bars);
      const want = Array.isArray(a.attach) ? a.attach.map((x) => oneOf(x, ATTACH, 'attach')) : [];
      const done = async (out: object) => (want.length ? attach(out, await mediaFor(r, want)) : out);
      const segs = () => segments(part.pcm, sr, part.bounds).map((s, i) => ({ bar: part.first + i, lufs: r1(s.lufs), peak_dbfs: r1(s.peak_dbfs) }));
      switch (what) {
        case 'mix': {
          const L = loudness(part.pcm, sr), st = stereo(part.pcm), sp = spectrum(part.pcm, sr);
          const pb = segs();
          const asm = assess({ loudness: L, stereo: st, spectrum: sp, seconds: part.pcm.length / 2 / sr, bars: pb.length, perBarLufs: pb.map((b) => b.lufs), loop: r.loop, brief: contextOf(store.project).brief });
          return done({ render: r.id, bars: `${part.first}–${part.first + part.bounds.length - 2}`, loudness: L, stereo: st, spectrum: sp, per_bar: pb, assessment: assessmentOut(asm) });
        }
        case 'spectrum': {
          const pcm = a.track !== undefined ? stemOf(r, a.track).pcm : part.pcm;
          const sp = spectrum(pcm, sr);
          const perBar = segments(pcm, sr, a.track !== undefined ? r.bars : part.bounds).map((s, i) => ({ bar: (a.track !== undefined ? r.firstBar : part.first) + i, bands: Object.fromEntries(Object.entries(s.bands).map(([k, v]) => [k, r1(v)])) }));
          return done({ render: r.id, of: a.track !== undefined ? `track ${a.track}` : 'master', ...sp, per_bar: perBar.length <= 16 ? perBar : undefined });
        }
        case 'masking': {
          const s = summarise(r);
          return done({
            render: r.id, clashes: s.masking.map((m) => ({ a: m.a, b: m.b, band: m.band, bars: runs(m.segments.map((i) => r.firstBar + i)), severity: r2(m.severity) })),
            in_time: s.maskingInTime.map((m) => inTimeOut(m, r.firstBar)),
            how_to_read: 'clashes compare band levels per bar (spectral overlap). in_time reads the same pairs the way listening works: how much of the time both sound in the band together, how far apart their levels are (within 6 dB they compete; a track 6–20 dB under another in its own main band is buried), whether their attacks land together, and how sensitive hearing is there. perceptual is uncalibrated: use it to rank pairs and compare versions.',
            note: s.masking.length || s.maskingInTime.length ? undefined : 'no two tracks carry strong energy in the same band at the same time',
          });
        }
        case 'stereo': {
          const pcm = a.track !== undefined ? stemOf(r, a.track).pcm : part.pcm;
          const st = stereo(pcm), bands = stereoBands(pcm, sr);
          const image = a.track !== undefined ? [] : stereoByStem(r.stems.filter((x) => isTrackChain(x.chain) && !r.project.tracks[x.chain]?.group).map((x) => ({ name: `${x.chain + 1} ${x.name}`, pcm: a.bars ? x.pcm.subarray(part.offset, part.offset + part.pcm.length) : x.pcm })));
          return done({
            render: r.id, of: a.track !== undefined ? `track ${a.track}` : 'master', full_band: st,
            by_band: bands, ...(image.length ? { by_track: image } : {}), reading: widthStory(st.width, bands, image),
            how_to_read: 'width = side over mid energy (0 mono); correlation −1..1 (below 0 cancels in mono); mono_loss_db: level lost folding to mono (0 mono, about −3 uncorrelated, much lower: cancellation); share_db: how much that band weighs in the full-band numbers. by_track: who makes the side energy (side_share) and who holds the centre (mid_share).',
          });
        }
        case 'groove': {
          const src = a.track !== undefined ? stemOf(r, a.track).pcm : r.master;
          const ons = onsets(src, sr);
          const g = groove(ons, sr, r.bpm, 0, r.bars.length - 1);
          let relative: object | undefined;
          if (a.relative_to !== undefined) {
            const ref = onsets(stemOf(r, a.relative_to).pcm, sr);
            const window = sr * 0.06;
            const d: number[] = [];
            for (const o of ons) {
              let best = Infinity;
              for (const q of ref) { const x = o.frame - q.frame; if (Math.abs(x) < Math.abs(best)) best = x; }
              if (Math.abs(best) <= window) d.push((best / sr) * 1000);
            }
            const mean = d.length ? d.reduce((x, y) => x + y, 0) / d.length : null;
            relative = { to_track: a.relative_to, together: d.length, of: ons.length, mean_offset_ms: r1(mean), note: mean === null ? 'no onsets land near the other track\'s' : `${Math.abs(mean) < 3 ? 'tight with' : mean > 0 ? 'behind' : 'ahead of'} track ${a.relative_to} by ${Math.abs(Math.round(mean * 10) / 10)} ms on average` };
          }
          return done({ render: r.id, of: a.track !== undefined ? `track ${a.track}` : 'master', bpm: r.bpm, ...g, ...(relative ? { relative } : {}) });
        }
        case 'dynamics': {
          const L = loudness(part.pcm, sr);
          const secs = (contextOf(store.project).sections ?? []).flatMap((s) => {
            const map = meterMap(store.project.arrangement?.meter);
            const a0 = Math.floor(map.bar(s.startTick)) - r.firstBar, a1 = Math.ceil(map.bar(s.startTick + s.lengthTicks)) - r.firstBar;
            if (a0 < 0 || a1 > r.bars.length - 1 || a1 <= a0) return [];
            const pcm = r.master.subarray(r.bars[a0]! * 2, r.bars[a1]! * 2);
            const l = loudness(pcm, sr);
            return [{ section: s.name, lufs: l.integrated_lufs, short_term_max_lufs: l.short_term_max_lufs, crest_db: l.crest_db, ...(s.energy !== undefined ? { intended_energy: s.energy } : {}) }];
          });
          const pb = segs();
          const asm = assess({ loudness: L, seconds: part.pcm.length / 2 / sr, bars: pb.length, perBarLufs: pb.map((b) => b.lufs), loop: r.loop, brief: contextOf(store.project).brief });
          return done({ render: r.id, loudness: L, per_bar: pb, ...(secs.length ? { sections: secs } : {}), assessment: assessmentOut(asm) });
        }
        case 'stem': {
          const s = stemOf(r, a.track);
          const L = loudness(s.pcm, sr), st = stereo(s.pcm), sp = spectrum(s.pcm, sr);
          const g = groove(onsets(s.pcm, sr), sr, r.bpm, 0, r.bars.length - 1);
          const asm = assess({ loudness: L, stereo: st, spectrum: sp, seconds: s.pcm.length / 2 / sr, bars: r.bars.length - 1, loop: r.loop, of: 'stem' });
          return done({ render: r.id, track: a.track, name: s.name, loudness: L, stereo: st, spectrum: sp, groove: g, per_bar: segments(s.pcm, sr, r.bars).map((x, i) => ({ bar: r.firstBar + i, lufs: r1(x.lufs) })), assessment: assessmentOut(asm) });
        }
      }
    },
  },
  {
    name: 'compare_audio',
    description: 'Compare versions at matched loudness, so louder never just sounds better. Either renders a and b (ids from render_preview), or variants: [names] (saved with variant save), rendered over the same range (default as render_preview) with now (the current project) first unless include_now is false; the project is put back afterwards. For each: loudness, peak, crest, width, balance by band; against the first: how much gain matches their loudness, the band differences after matching (+ = more in this one), how different they really are (difference_db: −40 nearly the same, −6 very different). attach: ["spectrogram"] adds each one\'s picture.',
    inputSchema: obj({ a: { type: 'string' }, b: { type: 'string' }, variants: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 6 }, include_now: { type: 'boolean' }, range: RANGE, attach: { type: 'array', items: enumOf(ATTACH), maxItems: 2 } }),
    readOnly: true,
    async run(store, a) {
      let list: Render[];
      if (Array.isArray(a.variants)) {
        const names = a.variants.map((v, i) => str(v, `variants[${i}]`, 40));
        try { list = await renderVariants(store, names, a.include_now !== false, rangeOf(store, a.range)); } catch (e) { throw e instanceof ToolError ? e : new ToolError(e instanceof Error ? e.message : String(e)); }
      } else {
        if (a.a === undefined || a.b === undefined) throw new ToolError('pass a and b (render ids) or variants');
        list = [renderOf(a.a), renderOf(a.b)];
      }
      if (list.length < 2) throw new ToolError('need at least two to compare');
      const sr = list[0]!.sampleRate;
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
      const want = Array.isArray(a.attach) ? a.attach.map((x) => oneOf(x, ATTACH, 'attach')) : [];
      const out = { versions: rows, versus: vs };
      if (!want.length) return out;
      const media = (await Promise.all(list.map((r) => mediaFor(r, want.filter((w) => w === 'spectrogram'))))).flat();
      return attach(out, media);
    },
  },
  {
    name: 'analyse_music',
    description: 'What is happening musically, read from the notes (no rendering): estimated key, chords per bar, harmonic tension, each track\'s role, range, density, velocity and timing spread, polyphony and repetition, register overlaps, recurring motifs, arrangement energy and contrast (timeline), and observations such as kick/bass coincidence, long unchanged stretches, notes held across chord changes, stuck or overlapping notes, notes outside the key. Observations describe; they are not rules (dissonance, repetition and odd timing are often the point). scope: { clip: { track, slot } } | { scene: n } | { bars: [from, to] } (timeline); default: the timeline if it has regions, else the selected scene.',
    inputSchema: obj({ scope: { type: 'object', properties: { clip: { type: 'object' }, scene: { type: 'integer', minimum: 1, maximum: SCENES }, bars: { type: 'array', items: { type: 'number' } } }, additionalProperties: false } }),
    readOnly: true,
    run(store, a) {
      const p = store.project;
      const s = (a.scope ?? {}) as Record<string, unknown>;
      let scope: Parameters<typeof analyseMusic>[1]['scope'];
      if (s.clip !== undefined) {
        const c = s.clip as Record<string, unknown>;
        scope = { kind: 'clip', track: track0(c?.track), slot: intIn(c?.slot, 1, SCENES, 'scope.clip.slot') - 1 };
      } else if (s.scene !== undefined) scope = { kind: 'scene', row: intIn(s.scene, 1, SCENES, 'scope.scene') - 1 };
      else if (s.bars !== undefined) {
        if (!Array.isArray(s.bars) || s.bars.length !== 2) throw new ToolError('scope.bars is [from, to]');
        const map = meterMap(store.project.arrangement?.meter);
        const first = intIn(s.bars[0], 1, 4096, 'bars[0]');
        scope = { kind: 'timeline', startTick: map.tick(first), endTick: map.tick(intIn(s.bars[1], first, 4096, 'bars[1]') + 1) };
      } else scope = store.arrangement.lanes.some((l) => l.length) ? { kind: 'timeline' } : { kind: 'scene', row: store.scene };
      const roles: Record<number, string> = {};
      const c = contextOf(p);
      p.tracks.forEach((t, i) => { const r = c.roles?.[t.id]; if (r) roles[i] = r; });
      return analyseMusic(p, { scope, drumKinds: drumKinds(store), roles });
    },
  },
];
