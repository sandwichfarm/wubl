// Outcome score of a run, from the studio's own measurements. Pure.
//
// Inputs, read from the page after each turn (see real-models.mjs):
//   notes  the task track's scene-1 clip: [{ tick, dur, pitch, vel }] (or null: no clip there)
//   ears   the studio's last render_preview summary (store.ears), reduced to
//          { lufs, truePeak, centroid, bands: { sub, bass, …, air }, perBarLufs: [] } (or null: never rendered)
// The score is the fraction of the task's criteria met after the refine turn (0..1). A criterion that cannot be
// measured (no clip, no render) counts as not met and says so. When an edit ran after the last render, the render
// no longer describes the music: the run is flagged `stale` (its audio criteria are still scored on that render).

import { SIXTEENTH, TICKS_PER_BAR } from './tasks.mjs';

const r2 = (x) => (typeof x === 'number' ? Math.round(x * 100) / 100 : x);
// A comparison over a silent render (bands at -Infinity, centroid 0) can come out true; a value that is not a finite
// number is never a pass. The first real run (2026-12-15) scored silence as "sub ≤ bass" and "brighter" before this.
const crit = (id, ok, value, target) => {
  const bad = typeof value === 'number' && !Number.isFinite(value);
  return { id, ok: !!ok && !bad, value: value === undefined || bad ? null : r2(value), target, ...(bad ? { note: 'no measurable signal (silent render)' } : {}) };
};
const missing = (id, why, target) => ({ id, ok: false, value: null, target, note: why });

function noteFacts(notes) {
  if (!notes?.length) return null;
  const end = Math.max(...notes.map((n) => n.tick + n.dur));
  const starts = new Map();
  for (const n of notes) starts.set(n.tick, (starts.get(n.tick) ?? 0) + 1);
  return {
    count: notes.length,
    bars: end / TICKS_PER_BAR,
    onGrid: notes.filter((n) => n.tick % SIXTEENTH === 0).length / notes.length,
    voices: new Set(notes.map((n) => n.pitch)).size,
    maxStack: Math.max(...starts.values()),
    inKey: (key) => notes.filter((n) => key.includes(((n.pitch % 12) + 12) % 12)).length / notes.length,
  };
}

/** Score one run of a task. */
export function scoreRun(task, obs) {
  const g = task.goals;
  const after = obs?.refine ?? {};
  const before = obs?.compose ?? {};
  const f = noteFacts(after.notes);
  const e = after.ears;
  const out = [];
  const audio = (id, target, test) => (e ? test(e) : out.push(missing(id, 'no render_preview after the refine turn', target)));

  if (task.id === 'bass') {
    out.push(f ? crit('notes', f.count >= g.minNotes, f.count, `≥ ${g.minNotes}`) : missing('notes', 'no clip in scene 1 of the task track', `≥ ${g.minNotes}`));
    if (f) out.push(crit('in_key', f.inKey(g.key) >= g.inKeyMin, f.inKey(g.key), `≥ ${g.inKeyMin} of notes in A minor`), crit('bars', f.bars >= g.minBars, f.bars, `≥ ${g.minBars} bars`));
    audio('true_peak', `≤ ${g.truePeakMax} dBTP`, (x) => out.push(crit('true_peak', x.truePeak <= g.truePeakMax, x.truePeak, `≤ ${g.truePeakMax} dBTP`)));
    audio('lufs', `${g.lufs[0]}..${g.lufs[1]} LUFS`, (x) => out.push(crit('lufs', x.lufs >= g.lufs[0] && x.lufs <= g.lufs[1], x.lufs, `${g.lufs[0]}..${g.lufs[1]} LUFS`)));
    audio('sub_vs_bass', 'sub ≤ bass (dB share)', (x) => out.push(crit('sub_vs_bass', (x.bands?.sub ?? -Infinity) <= (x.bands?.bass ?? -Infinity), (x.bands?.sub ?? NaN) - (x.bands?.bass ?? NaN), 'sub − bass ≤ 0 dB')));
  } else if (task.id === 'drums') {
    out.push(f ? crit('notes', f.count >= g.minNotes, f.count, `≥ ${g.minNotes}`) : missing('notes', 'no clip in scene 1 of the task track', `≥ ${g.minNotes}`));
    if (f) out.push(crit('voices', f.voices >= g.minVoices, f.voices, `≥ ${g.minVoices} drum voices`), crit('on_grid', f.onGrid >= g.onGrid, f.onGrid, 'every hit on the 1/16 grid'));
    audio('bar_spread', `≤ ${g.perBarSpreadMax} LU`, (x) => {
      const bars = (x.perBarLufs ?? []).filter((v) => typeof v === 'number' && Number.isFinite(v));
      const spread = bars.length ? Math.max(...bars) - Math.min(...bars) : NaN;
      out.push(crit('bar_spread', bars.length >= 2 && spread <= g.perBarSpreadMax, spread, `≤ ${g.perBarSpreadMax} LU between bars`));
    });
    audio('true_peak', `≤ ${g.truePeakMax} dBTP`, (x) => out.push(crit('true_peak', x.truePeak <= g.truePeakMax, x.truePeak, `≤ ${g.truePeakMax} dBTP`)));
  } else if (task.id === 'pad') {
    out.push(f ? crit('chords', f.maxStack >= g.minChordNotes, f.maxStack, `≥ ${g.minChordNotes} notes at once`) : missing('chords', 'no clip in scene 1 of the task track', `≥ ${g.minChordNotes} notes at once`));
    if (f) out.push(crit('bars', f.bars >= g.minBars, f.bars, `≥ ${g.minBars} bars`));
    const b = before.ears;
    if (e && b) {
      out.push(crit('brighter', e.centroid >= b.centroid * g.centroidRatioMin, e.centroid / b.centroid, `centroid × ≥ ${g.centroidRatioMin}`));
      out.push(crit('more_air', (e.bands?.air ?? -Infinity) - (b.bands?.air ?? Infinity) >= g.airGainMinDb, (e.bands?.air ?? NaN) - (b.bands?.air ?? NaN), `air +≥ ${g.airGainMinDb} dB`));
    } else {
      const why = !b ? 'no render after the compose turn to compare with' : 'no render after the refine turn';
      out.push(missing('brighter', why, `centroid × ≥ ${g.centroidRatioMin}`), missing('more_air', why, `air +≥ ${g.airGainMinDb} dB`));
    }
    audio('true_peak', `≤ ${g.truePeakMax} dBTP`, (x) => out.push(crit('true_peak', x.truePeak <= g.truePeakMax, x.truePeak, `≤ ${g.truePeakMax} dBTP`)));
  } else {
    throw new Error(`no scorer for task ${task.id}`);
  }
  const met = out.filter((c) => c.ok).length;
  return { score: out.length ? Math.round((met / out.length) * 1000) / 1000 : 0, met, of: out.length, criteria: out, stale: !!obs?.staleRefine };
}
