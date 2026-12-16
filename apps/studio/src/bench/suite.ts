// The module workbench's automatic tests. Each one plays the module through fixed, deterministic scenarios and
// measures what came out: silence, DC offset, clicks (note on/off, voice steals, parameter jumps), aliasing,
// tuning, frequency response, stability at parameter extremes, CPU, determinism and block-size invariance.
// Every check gives one status, one number and, when it is not a pass, a hint at the usual fix.

import type { DeviceEvent, Hello, ParamSpec } from '@wubl/protocol';
import { BIG, mix, noise, play, sine, SR, type Driver, type Opener, type Played } from './driver.ts';
import {
  amplitudeSpectrum, clicksAt, dbOf, dcOf, decayFrames, firstNonFinite, foldedAliases, harmonics, lastSound, latencyOf, levelStep, mono, onBin,
  peakNear, peakOf, r1, r2, r3, rmsOf, transfer, type Click, type Harmonics, type Mark, type Response,
} from './measure.ts';

export type Status = 'pass' | 'warn' | 'fail' | 'info';
export const CHECK_IDS = ['silence', 'dc', 'clicks', 'aliasing', 'tuning', 'polyphony', 'response', 'dry', 'stability', 'level', 'cpu', 'determinism', 'blocks'] as const;
export type CheckId = (typeof CHECK_IDS)[number];

export interface Check {
  readonly id: CheckId;
  readonly status: Status;
  /** The headline number, with its unit. */
  readonly value: string;
  readonly detail: string;
  readonly hint?: string;
  /** Where it happened: times in ms within the scenario named. */
  readonly at?: readonly { readonly ms: number; readonly what: string }[];
}

/** Assertions on an effect's frequency response at its test params: a band must sit within [min, max] dB. */
export interface Expect { readonly hz: readonly [number, number]; readonly min_db?: number; readonly max_db?: number }

export interface Options {
  /** Run only these checks (default: all that apply). */
  readonly checks?: readonly CheckId[];
  /** Param values to test at instead of the defaults. */
  readonly params?: Readonly<Record<string, number>>;
  readonly expect?: readonly Expect[];
}

/** What the scenarios fill in beside the checks. */
type Extras = { -readonly [K in 'response' | 'spectrum' | 'aliasing']?: Report[K] };

export interface Report {
  readonly module: { readonly name: string; readonly role: 'instrument' | 'effect'; readonly params: number; readonly drum: boolean };
  readonly verdict: 'pass' | 'warn' | 'fail';
  readonly summary: string;
  readonly checks: readonly Check[];
  /** Render time per 512 frames, ms (the studio's block), per scenario. null if the module's runtime does not report it. */
  readonly cpu: { readonly ms_per_block: number | null; readonly worst: string | null; readonly scenarios: Readonly<Record<string, number | null>> };
  /** Effects: magnitude response at the test params (noise in). */
  readonly response?: Response;
  /** Instruments: harmonics of C4; effects: of a 1 kHz sine at −6 dBFS. */
  readonly spectrum?: { readonly hz: readonly number[]; readonly db: readonly number[] };
  /** Aliasing per test (note or input frequency), dB relative to the fundamental. */
  readonly aliasing?: readonly { readonly at: string; readonly db: number; readonly hz?: number }[];
  readonly rendered_s: number;
  readonly took_ms: number;
}

const midiToHz = (n: number) => 440 * 2 ** ((n - 69) / 12);
const ms = (frames: number) => Math.round((frames / SR) * 1000);
const S = (s: number) => Math.round(s * SR);
const fmt = (db: number) => `${db > 0 ? '+' : ''}${r1(db)} dB`;
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (n: number) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
const isMix = (p: ParamSpec) => /^(mix|wet|dry\/?wet|blend)$/i.test(p.id) || /^(MIX|WET|BLEND)$/i.test(p.name);
const isHz = (p: ParamSpec) => /hz/i.test(p.unit ?? '') || /cut|freq|tone|bright/i.test(p.id);
const isDrive = (p: ParamSpec) => /drive|sat|dist|fold|crush|gain|heat|push|amount/i.test(p.id);

/** All renders of one run, so CPU can be read per scenario afterwards. */
class Runs {
  readonly cpu = new Map<string, { ms: number; frames: number; known: boolean }>();
  frames = 0;
  /** Scenarios in which the module threw: the run goes on with silence there, and stability fails naming them. */
  readonly faults: string[] = [];
  constructor(readonly d: Driver, readonly base: Readonly<Record<string, number>>) {}
  async play(name: string, plan: { frames: number; events?: readonly DeviceEvent[]; input?: Float32Array; block?: number; params?: Readonly<Record<string, number>> }): Promise<Played> {
    let r: Played;
    try { r = await play(this.d, { ...plan, params: { ...this.base, ...plan.params } }); } catch (e) {
      const set = Object.entries(plan.params ?? {}).map(([k, v]) => `${k} ${v}`).join(', ');
      this.faults.push(`${name}${set ? ` (${set})` : ''}: ${e instanceof Error ? e.message : String(e)}`);
      return { pcm: new Float32Array(plan.frames * 2), ms: [], block: plan.block ?? BIG };
    }
    const c = this.cpu.get(name) ?? { ms: 0, frames: 0, known: true };
    for (const m of r.ms) { if (m === null) c.known = false; else c.ms += m; }
    c.frames += plan.frames;
    this.cpu.set(name, c);
    this.frames += plan.frames;
    return r;
  }
}

const pass = (id: CheckId, value: string, detail: string): Check => ({ id, status: 'pass', value, detail });

/**
 * Polyphony and voice stealing: the 12 notes of one octave (C5–B5, so no note's harmonics land on another's
 * fundamental) start 80 ms apart and are all held. At the end, which fundamentals still sound says how many voices
 * the module has and which notes it stole: the oldest should go first.
 */
async function polyphony(runs: Runs): Promise<Check> {
  const notes = Array.from({ length: 12 }, (_, i) => 72 + i), step = S(0.08), hold = step * notes.length + S(0.4), N = 16384;
  const r = await runs.play('polyphony', { frames: hold, events: notes.map((n, i) => ON(i * step, n, 0.6)) });
  const x = mono(r.pcm);
  const spec = amplitudeSpectrum(x, x.length - N, N);
  const amps = notes.map((n) => peakNear(spec, SR, N, midiToHz(n) * 2 ** (-40 / 1200), midiToHz(n) * 2 ** (40 / 1200))?.amp ?? 0);
  const top = Math.max(...amps);
  if (top <= 0) return { id: 'polyphony', status: 'info', value: 'no pitch', detail: 'no clear fundamentals at C5–B5 with 12 notes held, so voices cannot be counted' };
  const on = amps.map((a) => a > top * 10 ** (-30 / 20));
  const count = on.filter(Boolean).length;
  const names = (want: boolean) => notes.filter((_, i) => on[i] === want).map(noteName);
  if (count === notes.length) return pass('polyphony', '12+ voices', 'all 12 notes of C5–B5 still sound when held together');
  // Stealing oldest first leaves the newest `count` notes sounding.
  const newest = on.every((v, i) => v === (i >= notes.length - count));
  if (count === 1) return { id: 'polyphony', status: newest ? 'info' : 'warn', value: 'mono', detail: newest ? 'one voice: each new note takes over (a mono or legato module)' : `one voice, but the note left sounding is ${names(true)[0]}, not the newest (B5)`, ...(newest ? {} : { hint: 'A new note should take the voice: give the newest note priority.' }) };
  if (newest) return { ...pass('polyphony', `${count} voices`, `${count} of 12 held notes sound; the ${12 - count} oldest (${names(false).slice(0, 3).join(' ')}${12 - count > 3 ? '…' : ''}) were stolen, oldest first`), ...(count < 4 ? { status: 'warn' as Status, hint: 'Fewer than 4 voices cuts chords short: allocate more voices if the CPU allows.' } : {}) };
  return { id: 'polyphony', status: 'warn', value: `${count} voices`, detail: `${count} of 12 held notes sound, but newer notes were lost while older ones still play (silent: ${names(false).join(' ')})`, hint: 'Steal the oldest voice (VoiceAllocator.take does), not the newest, so the last notes played are heard.' };
}

/** Run the automatic tests on the module `open` gives. Opens at most two instances (one for determinism). */
export async function testModule(open: Opener, opts: Options = {}): Promise<Report> {
  const t0 = performance.now();
  const d = await open();
  try {
    const h = d.hello;
    const want = (id: CheckId) => !opts.checks || opts.checks.includes(id);
    const base = Object.fromEntries(Object.entries(opts.params ?? {}).filter(([k]) => h.params.some((p) => p.id === k)));
    const runs = new Runs(d, base);
    const checks: Check[] = [];
    const out: Extras = {};
    if (h.role === 'instrument') await instrumentChecks(runs, h, want, checks, out);
    else await effectChecks(runs, h, want, checks, out, opts.expect ?? []);
    if (want('stability')) checks.push(await stability(runs, h));
    if (want('determinism') || want('blocks')) checks.push(...await sameness(runs, open, h, want));
    // CPU under load: a held chord (instruments) or loud noise (effects), whatever else ran.
    if (want('cpu')) await runs.play('load', h.role === 'instrument'
      ? { frames: S(0.5), events: (h.voices?.length ? h.voices.map((_, i) => 36 + i) : [48, 52, 55, 59, 62, 65, 69, 72]).map((n) => ON(0, n)) }
      : { frames: S(0.5), input: noise(S(0.5), 0.5) });
    const cpu = cpuOf(runs);
    if (runs.faults.length) {
      const i = checks.findIndex((c) => c.id === 'stability');
      const prior = i >= 0 && checks[i]!.status === 'fail' ? `${checks[i]!.detail}; ` : '';
      const c: Check = { id: 'stability', status: 'fail', value: `threw ${runs.faults.length}×`, detail: `${prior}the module threw in ${runs.faults.slice(0, 3).join('; ')}${runs.faults.length > 3 ? `; and ${runs.faults.length - 3} more` : ''} (other checks there saw silence)`, hint: 'Guard indexing and divisions against every param value in range (round and clamp indices), and never let render throw.' };
      if (i >= 0) checks[i] = c; else checks.push(c);
    }
    if (want('cpu')) checks.push(cpuCheck(cpu));
    const order = (c: Check) => CHECK_IDS.indexOf(c.id);
    checks.sort((a, b) => order(a) - order(b));
    const fails = checks.filter((c) => c.status === 'fail'), warns = checks.filter((c) => c.status === 'warn');
    return {
      module: { name: h.name, role: h.role, params: h.params.length, drum: !!h.voices?.length },
      verdict: fails.length ? 'fail' : warns.length ? 'warn' : 'pass',
      summary: fails.length || warns.length
        ? [fails.length ? `${fails.length} failed (${fails.map((c) => c.id).join(', ')})` : '', warns.length ? `${warns.length} to look at (${warns.map((c) => c.id).join(', ')})` : ''].filter(Boolean).join('; ')
        : `all ${checks.length} checks passed`,
      checks,
      cpu,
      ...out,
      rendered_s: r1(runs.frames / SR),
      took_ms: Math.round(performance.now() - t0),
    };
  } finally {
    d.close();
  }
}

// ---------------------------------------------------------------- instruments

const ON = (t: number, note: number, vel = 0.8): DeviceEvent => ({ t, kind: 'on', note, vel });
const OFF = (t: number, note: number): DeviceEvent => ({ t, kind: 'off', note });

async function instrumentChecks(runs: Runs, h: Hello, want: (id: CheckId) => boolean, checks: Check[], out: Extras): Promise<void> {
  const drum = !!h.voices?.length;
  // The main take: 100 ms of nothing, C4 held for a second, released, 1.4 s of tail.
  const at = S(0.1), off = S(1.1), len = S(2.5);
  const note = drum ? 36 : 60;
  const main = await runs.play('note', { frames: len, events: [ON(at, note), OFF(off, note)] });
  const x = mono(main.pcm);

  if (want('silence')) {
    const before = lastSound(main.pcm.subarray(0, at * 2));
    // Panic: everything must be exact zeros shortly after.
    const p = S(0.5), pan = await runs.play('panic', { frames: S(0.8), events: [ON(0, note, 1), ON(0, note + 7, 1), { t: p, kind: 'panic' }] });
    const tail = pan.pcm.subarray(p * 2);
    const zeroAt = lastSound(tail);
    const released = lastSound(main.pcm);
    const silentAfterRelease = released < len;
    const fails: string[] = [];
    if (before > 0) fails.push(`sound before the first note (${fmt(dbOf(peakOf(main.pcm, 0, at * 2)))})`);
    if (zeroAt > S(0.1)) fails.push(`not silent ${ms(S(0.1))} ms after panic (${fmt(dbOf(peakOf(tail, S(0.1) * 2)))} still at the end)`);
    checks.push(fails.length
      ? { id: 'silence', status: 'fail', value: fails.length === 1 && before > 0 ? 'noise before note' : 'no silence after panic', detail: fails.join('; '), hint: 'Instruments must output exact zeros before their first note and soon after panic(): skip the voice loop when no voice is active and reset envelopes, filters and delay lines in panic().' }
      : silentAfterRelease
        ? pass('silence', `zero after ${ms(zeroAt)} ms`, `exact zeros before the first note, ${ms(zeroAt)} ms after panic and ${ms(released - off)} ms after the last note-off`)
        : { id: 'silence', status: 'warn', value: 'tail never ends', detail: `exact zeros before the first note and after panic, but still ${fmt(dbOf(peakOf(main.pcm, (len - S(0.1)) * 2)))} 1.4 s after the note-off`, hint: 'A release that only decays exponentially never reaches zero: snap the envelope to 0 below about −100 dB and stop the voice.' });
  }

  if (want('polyphony') && !drum) checks.push(await polyphony(runs));

  // Sustain window for DC, tuning and spectrum.
  const s0 = at + S(0.3), s1 = off;
  if (want('dc')) checks.push(dcCheck(dcOf(main.pcm, s0, s1), `the sustain of ${noteName(note)}`));

  let harm: Harmonics | null = null;
  if (!drum && (want('tuning') || want('aliasing'))) {
    const N = 16384;
    const spec = amplitudeSpectrum(x, s1 - N, N);
    const pk = peakNear(spec, SR, N, midiToHz(note) * 0.5 ** (1 / 12), midiToHz(note) * 2 ** (1 / 12));
    if (pk) {
      harm = harmonics(spec, SR, N, pk.hz);
      out.spectrum = spectrumOf(spec, N);
    }
  }
  if (want('tuning') && !drum) checks.push(await tuning(runs));

  if (want('clicks')) checks.push(await instrumentClicks(runs, h, main, x, at, off, note, drum));
  if (want('aliasing') && !drum) {
    const a = await instrumentAliasing(runs, h, harm);
    checks.push(a.check);
    out.aliasing = a.rows;
  }
  if (want('level')) {
    const chord = await runs.play('chord', { frames: S(0.8), events: [48, 55, 60, 64, 67, 72].flatMap((n) => [ON(0, drum ? 36 + (n % (h.voices!.length)) : n, 1), OFF(S(0.6), drum ? 36 + (n % (h.voices!.length)) : n)]) });
    checks.push(levelCheck(Math.max(peakOf(chord.pcm), peakOf(main.pcm)), drum ? 'six voices at full velocity' : 'a six-note chord at full velocity'));
  }
}

async function tuning(runs: Runs): Promise<Check> {
  // A4 must be 440 Hz: measure it on a held note.
  const r = await runs.play('tuning', { frames: S(0.6), events: [ON(0, 69)] });
  const N = 16384, x = mono(r.pcm);
  const spec = amplitudeSpectrum(x, x.length - N, N);
  const top = peakNear(spec, SR, N, 30, 8000);
  let pk = peakNear(spec, SR, N, 440 * 2 ** (-1 / 24 * 3), 440 * 2 ** (3 / 24));
  // A pitch stands out of its neighbourhood; filtered noise has a highest bin too, but no peak.
  if (pk) {
    const k0 = Math.floor((pk.hz * 0.9 * N) / SR), k1 = Math.ceil((pk.hz * 1.1 * N) / SR);
    const near = Array.from(spec.subarray(k0, k1)).sort((a, b) => a - b);
    if (pk.amp < 30 * near[near.length >> 1]!) pk = null;
  }
  if (!top) return { id: 'tuning', status: 'warn', value: 'no sound', detail: 'A4 (MIDI 69) made no sound', hint: 'Every note 0–127 should play.' };
  if (!pk || pk.amp < top.amp * 0.05) {
    const cents = 1200 * Math.log2(top.hz / 440);
    const oct = Math.round(cents / 1200);
    if (oct !== 0 && Math.abs(cents - oct * 1200) < 15) return { id: 'tuning', status: 'info', value: `${oct > 0 ? '+' : ''}${oct} oct`, detail: `A4 plays ${r1(top.hz)} Hz: in tune, ${Math.abs(oct)} octave${Math.abs(oct) > 1 ? 's' : ''} ${oct > 0 ? 'up' : 'down'}` };
    return { id: 'tuning', status: 'info', value: 'no clear pitch', detail: `A4's strongest component is ${Math.round(top.hz)} Hz (${r1(cents)} cents from 440): inharmonic or not pitched` };
  }
  const cents = 1200 * Math.log2(pk.hz / 440);
  const st: Status = Math.abs(cents) > 25 ? 'fail' : Math.abs(cents) > 5 ? 'warn' : 'pass';
  return st === 'pass'
    ? pass('tuning', `${r1(cents)} cents`, `A4 plays ${r2(pk.hz)} Hz`)
    : { id: 'tuning', status: st, value: `${cents > 0 ? '+' : ''}${r1(cents)} cents`, detail: `A4 plays ${r2(pk.hz)} Hz, not 440`, hint: 'Use midiToHz(note) for pitch; check phase increments use freq / sampleRate and that detune is centred.' };
}

async function instrumentClicks(runs: Runs, h: Hello, main: Played, x: Float64Array, at: number, off: number, note: number, drum: boolean): Promise<Check> {
  const found: { scenario: string; c: Click }[] = [];
  // Note on (a hard onset is a drum's nature, not a click) and note off.
  const m1: Mark[] = [...(drum ? [] : [{ at, label: `note-on ${noteName(note)}` }]), { at: off, label: `note-off ${noteName(note)}` }];
  for (const c of clicksAt(x, m1).clicks) found.push({ scenario: 'note', c });
  if (!drum) {
    const st = levelStep(x, off, S(0.005), S(0.2));
    if (st && st.db <= -12 && st.fraction > 0.8) found.push({ scenario: 'note', c: { at: off, label: `note-off ${noteName(note)} cuts the sound at once (no release)`, jump: 0, ratio: 0 } });
  }
  // Voice stealing: 24 notes 40 ms apart, each held 600 ms.
  if (!drum) {
    const ev: DeviceEvent[] = [], marks: Mark[] = [];
    for (let i = 0; i < 24; i++) {
      const t = S(0.05) + i * S(0.04), n = 48 + ((i * 7) % 24);
      ev.push(ON(t, n, 0.7), OFF(t + S(0.6), n));
      if (i >= 4) marks.push({ at: t, label: `note-on ${noteName(n)} with ${Math.min(i, 15)} notes held (voice steal)` });
    }
    const r = await runs.play('steal', { frames: S(1.8), events: ev });
    for (const c of clicksAt(mono(r.pcm), marks, { guard: 200 }).clicks) found.push({ scenario: 'steal', c });
  }
  // Parameter jumps: each param jumps to its max (or its last option) and back while a note is held.
  const params = h.params;
  if (params.length) {
    const ev: DeviceEvent[] = [ON(0, note)], marks: Mark[] = [];
    let t = S(0.3);
    for (const p of params) {
      const hi = p.options ? p.options.length - 1 : p.max, lo = p.options ? 0 : p.min;
      const to = Math.abs(hi - p.default) >= Math.abs(lo - p.default) ? hi : lo;
      ev.push({ t, kind: 'param', id: p.id, value: to }, { t: t + S(0.1), kind: 'param', id: p.id, value: p.default });
      marks.push({ at: t, label: `${p.name} ${p.default} → ${to}` }, { at: t + S(0.1), label: `${p.name} ${to} → ${p.default}` });
      t += S(0.2);
      // Drums are retriggered so something sounds at every jump.
      if (drum) ev.push(ON(t - S(0.05), note));
    }
    const r = await runs.play('params', { frames: t + S(0.1), events: ev });
    const y = mono(r.pcm);
    for (const c of clicksAt(y, marks).clicks) found.push({ scenario: 'params', c });
    if (!drum) found.push(...steps(y, h, marks));
  }
  return clickCheck(found, main, new Set(h.params.filter((p) => p.options).map((p) => p.name)));
}

/** Parameter jumps the module applies instantly (a level step within ~7 ms): zipper noise and clicks on smooth sounds. */
function steps(y: Float64Array, h: Hello, marks: readonly Mark[]): { scenario: string; c: Click }[] {
  const out: { scenario: string; c: Click }[] = [];
  for (const m of marks) {
    const p = h.params.find((q) => m.label.startsWith(`${q.name} `));
    if (!p || p.options) continue;
    const st = levelStep(y, m.at, S(0.005), S(0.08));
    if (st && Math.abs(st.db) >= 3 && st.fraction > 0.95) out.push({ scenario: 'params', c: { at: m.at, label: `${m.label} ${Math.abs(st.db) >= 59 ? (st.db > 0 ? 'starts the sound at once' : 'cuts the sound at once') : `steps the level ${st.db > 0 ? '+' : ''}${r1(st.db)} dB at once`}`, jump: 0, ratio: 0 } });
  }
  // One entry per click: a curvature spike and a step at the same mark are the same click.
  return out;
}

function clickCheck(found: { scenario: string; c: Click }[], _main: Played, optionNames: ReadonlySet<string> = new Set()): Check {
  if (!found.length) return pass('clicks', '0', 'no clicks at note-on, note-off, voice steals or parameter jumps');
  const seen = new Set<string>();
  found = found.filter((f) => { const k = `${f.scenario}:${f.c.at}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const at = found.slice(0, 8).map(({ scenario, c }) => ({ ms: ms(c.at), what: `${scenario}: ${c.label}${c.ratio ? ` (×${c.ratio} the sound's own sharpest edge)` : ''}` }));
  const kinds = new Set(found.map((f) => f.scenario));
  const hints: string[] = [];
  const jumped = [...new Set(found.filter((f) => f.scenario === 'params').map((f) => f.c.label.split(' ')[0]!))];
  const modes = jumped.filter((n) => /^[A-Z0-9]+$/.test(n) && optionNames.has(n)), smooth = jumped.filter((n) => !modes.includes(n));
  if (smooth.length) hints.push(`smooth ${smooth.join(', ')} with Smoother (or ramp over a block)`);
  if (modes.length) hints.push(`crossfade over a few ms when ${modes.join(', ')} switches mode`);
  if (found.some((f) => /note-off/.test(f.c.label))) hints.push('release with an envelope instead of cutting the voice');
  if (found.some((f) => /note-on/.test(f.c.label) && f.scenario === 'note')) hints.push('give the attack at least ~1 ms, or start oscillators at a zero crossing');
  if (kinds.has('steal')) hints.push('fade a stolen voice out over a few ms before reusing it');
  const params = found.every((f) => f.scenario === 'params');
  return { id: 'clicks', status: params && found.length <= 2 ? 'warn' : 'fail', value: `${found.length}`, detail: `${found.length} click${found.length > 1 ? 's' : ''}: ${at.slice(0, 3).map((a) => a.what).join('; ')}`, hint: hints.join('; '), at };
}

/** Aliasing for a pitched instrument: inharmonic energy at high notes against a low note (its design's own floor). */
async function instrumentAliasing(runs: Runs, h: Hello, c4: Harmonics | null): Promise<{ check: Check; rows: { at: string; db: number; hz?: number }[] }> {
  const N = 16384;
  const bright = Object.fromEntries(h.params.filter((p) => isHz(p) && !p.options).map((p) => [p.id, p.max]));
  const sets: [string, Readonly<Record<string, number>>][] = [['defaults', {}]];
  if (Object.keys(bright).length) sets.push([`${Object.keys(bright).map((k) => h.params.find((p) => p.id === k)!.name).join(', ')} at max`, bright]);
  const rows: { at: string; db: number; hz?: number; excess: number }[] = [];
  for (const [label, params] of sets) {
    const measure = async (n: number): Promise<Harmonics | null> => {
      const r = await runs.play('aliasing', { frames: S(0.5), events: [ON(0, n, 0.8)], params });
      const x = mono(r.pcm), spec = amplitudeSpectrum(x, x.length - N, N);
      const pk = peakNear(spec, SR, N, midiToHz(n) * 2 ** (-1 / 12), midiToHz(n) * 2 ** (1 / 12));
      return pk && pk.amp > 1e-4 ? harmonics(spec, SR, N, pk.hz) : null;
    };
    const low = label === 'defaults' && c4 ? c4 : await measure(60);
    if (!low) continue;
    if (low.inharmonicDb > -15) continue;
    for (const n of [84, 96]) {
      const hm = await measure(n);
      if (!hm) continue;
      rows.push({ at: `${noteName(n)}${label === 'defaults' ? '' : ` · ${label}`}`, db: hm.inharmonicDb, hz: hm.worst?.hz, excess: hm.inharmonicDb - low.inharmonicDb });
    }
  }
  if (!rows.length) return { check: { id: 'aliasing', status: 'info', value: 'not pitched', detail: 'no clear fundamental at C4–G7, so harmonics and aliases cannot be told apart' }, rows: [] };
  const worst = rows.reduce((a, b) => (b.db > a.db ? b : a));
  const st: Status = worst.db > -30 && worst.excess > 10 ? 'fail' : worst.db > -45 && worst.excess > 6 ? 'warn' : 'pass';
  const out = rows.map(({ excess: _e, ...r }) => r);
  const detail = `energy off the harmonic series: ${fmt(worst.db)} at ${worst.at}${worst.hz ? `, strongest stray component ${worst.hz} Hz` : ''}${st === 'pass' ? '' : ` (${fmt(worst.excess)} more than at C4)`}`;
  return {
    check: st === 'pass' ? pass('aliasing', fmt(worst.db), detail) : { id: 'aliasing', status: st, value: fmt(worst.db), detail, hint: 'Oscillators: use band-limited shapes (wubl Osc saw/square use polyBLEP). Waveshapers, FM and sync: oversample 2–4× and filter before decimating; keep the shaper smooth (tanh/softclip, not hard clipping).' },
    rows: out,
  };
}

// ---------------------------------------------------------------- effects

async function effectChecks(runs: Runs, h: Hello, want: (id: CheckId) => boolean, checks: Check[], out: Extras, expect: readonly Expect[]): Promise<void> {
  if (want('silence') || want('dc')) {
    const r = await runs.play('silence', { frames: S(0.5) });
    const p = peakOf(r.pcm);
    const dc = dcOf(r.pcm, 0, S(0.5));
    if (want('silence')) {
      checks.push(p === 0
        ? pass('silence', 'zero', 'silent input gives exact zeros')
        : { id: 'silence', status: 'warn', value: fmt(dbOf(p)), detail: `makes sound from silent input (peak ${fmt(dbOf(p))})`, hint: 'Unless it is meant to (noise, hiss), an effect should be silent when its input is: check feedback paths and constant offsets.' });
    }
    if (want('dc')) {
      const tone = await runs.play('dc', { frames: S(1), input: sine(S(1), 220, 0.5) });
      const t = dcOf(tone.pcm, S(0.2), S(1));
      const worst = [dc, t].reduce((a, b) => (Math.max(Math.abs(b[0]), Math.abs(b[1])) > Math.max(Math.abs(a[0]), Math.abs(a[1])) ? b : a));
      checks.push(dcCheck(worst, worst === dc ? 'silent input' : 'a 220 Hz sine at −6 dBFS'));
    }
  }

  if (want('response')) {
    const len = S(2.2);
    const input = noise(len, 0.25, 0, S(2));
    const r = await runs.play('response', { frames: len, input });
    const xi = mono(input), yo = mono(r.pcm);
    const lag = latencyOf(xi, yo, S(0.1));
    const shifted = yo.subarray(lag, lag + S(2) - S(0.1));
    const resp = transfer(xi.subarray(0, shifted.length), shifted, SR, 40);
    out.response = resp;
    checks.push(responseCheck(resp, lag, expect));
  }

  if (want('dry')) {
    const mixP = h.params.find(isMix);
    if (mixP && mixP.min === 0) {
      const input = mix(sine(S(0.6), 330, 0.4), noise(S(0.6), 0.1));
      const r = await runs.play('dry', { frames: S(0.6), input, params: { [mixP.id]: 0 } });
      let err = 0;
      // After 0.3 s: a smoothed MIX has had time to arrive at 0. A declared latency delays the dry path too.
      const lat = 2 * (h.latency ?? 0);
      for (let i = S(0.3) * 2; i < r.pcm.length; i++) err = Math.max(err, Math.abs(r.pcm[i]! - input[i - lat]!));
      checks.push(err <= 1e-5
        ? pass('dry', `${fmt(dbOf(err))}`, `${mixP.name} 0 passes the input through unchanged`)
        : { id: 'dry', status: 'fail', value: fmt(dbOf(err)), detail: `${mixP.name} 0 is not the dry signal: off by up to ${fmt(dbOf(err))}`, hint: 'At MIX 0 write the input sample straight to the output (no filter or gain on the dry path; delay it by exactly the declared latency, if any).' });
    }
  }

  if (want('clicks')) {
    const ev: DeviceEvent[] = [], marks: Mark[] = [];
    let t = S(0.3);
    for (const p of h.params) {
      const hi = p.options ? p.options.length - 1 : p.max, lo = p.options ? 0 : p.min;
      const to = Math.abs(hi - p.default) >= Math.abs(lo - p.default) ? hi : lo;
      ev.push({ t, kind: 'param', id: p.id, value: to }, { t: t + S(0.1), kind: 'param', id: p.id, value: p.default });
      marks.push({ at: t, label: `${p.name} ${p.default} → ${to}` }, { at: t + S(0.1), label: `${p.name} ${to} → ${p.default}` });
      t += S(0.2);
    }
    const len = t + S(0.1);
    const r = await runs.play('params', { frames: len, events: ev, input: sine(len, 220, 0.5) });
    const y = mono(r.pcm);
    const found = [...clicksAt(y, marks).clicks.map((c) => ({ scenario: 'params', c })), ...steps(y, h, marks)];
    checks.push(found.length ? clickCheck(found, r, new Set(h.params.filter((p) => p.options).map((p) => p.name))) : pass('clicks', '0', 'no clicks when any parameter jumps'));
  }

  if (want('aliasing')) {
    const N = 16384;
    const drive = Object.fromEntries(h.params.filter((p) => isDrive(p) && !p.options).map((p) => [p.id, p.max]));
    const sets: [string, Readonly<Record<string, number>>][] = [['defaults', {}]];
    if (Object.keys(drive).length) sets.push([`${Object.keys(drive).map((k) => h.params.find((p) => p.id === k)!.name).join(', ')} at max`, drive]);
    const rows: { at: string; db: number; hz?: number }[] = [];
    for (const [label, params] of sets) {
      for (const hz of [2500, 6500, 11000]) {
        const f = onBin(hz, SR, N);
        const r = await runs.play('aliasing', { frames: S(0.6), input: sine(S(0.6), f, 0.9), params });
        const y = mono(r.pcm);
        const a = foldedAliases(amplitudeSpectrum(y, y.length - N, N), SR, N, f, 48, 0.9);
        rows.push({ at: `${Math.round(f)} Hz${label === 'defaults' ? '' : ` · ${label}`}`, db: a.db, ...(a.db > -200 ? { hz: a.hz } : {}) });
      }
    }
    out.aliasing = rows;
    const worst = rows.reduce((a, b) => (b.db > a.db ? b : a));
    const st: Status = worst.db > -40 ? 'fail' : worst.db > -60 ? 'warn' : 'pass';
    const detail = worst.db <= -200 ? 'no folded harmonics: linear at these levels' : `strongest folded harmonic ${fmt(worst.db)} relative to a −1 dBFS tone in, at ${worst.hz} Hz, from ${worst.at}`;
    checks.push(st === 'pass' ? pass('aliasing', worst.db <= -200 ? 'none' : fmt(worst.db), detail) : { id: 'aliasing', status: st, value: fmt(worst.db), detail, hint: 'Oversample the nonlinearity 2–4× (upsample, shape, low-pass, decimate), or use a smoother curve (softclip/tanh instead of hard clipping or folding).' });
  }

  if (want('level')) {
    const r = await runs.play('level', { frames: S(0.5), input: sine(S(0.5), 100, 0.9) });
    checks.push(levelCheck(peakOf(r.pcm), 'a 100 Hz sine at −1 dBFS'));
  }

  // Spectrum of a 1 kHz sine for the picture and THD.
  {
    const N = 16384, f = onBin(1000, SR, N);
    const r = await runs.play('thd', { frames: S(0.5), input: sine(S(0.5), f, 0.5) });
    const y = mono(r.pcm);
    out.spectrum = spectrumOf(amplitudeSpectrum(y, y.length - N, N), N);
  }
}

function responseCheck(resp: Response, lag: number, expect: readonly Expect[]): Check {
  const top = Math.max(...resp.db);
  const coh = resp.coherence.reduce((a, b) => a + b, 0) / resp.coherence.length;
  const at1k = resp.db[resp.hz.findIndex((f) => f >= 1000)] ?? top;
  const bad: string[] = [];
  for (const e of expect) {
    const lo = Math.min(e.hz[0], e.hz[1]), hi = Math.max(e.hz[0], e.hz[1]);
    const pts = resp.hz.map((f, i) => [f, resp.db[i]!] as const).filter(([f]) => f >= lo && f <= hi);
    if (!pts.length) continue;
    const mn = Math.min(...pts.map((p) => p[1])), mx = Math.max(...pts.map((p) => p[1]));
    if (e.min_db !== undefined && mn < e.min_db) bad.push(`${lo}–${hi} Hz dips to ${fmt(mn)} (expected ≥ ${fmt(e.min_db)})`);
    if (e.max_db !== undefined && mx > e.max_db) bad.push(`${lo}–${hi} Hz reaches ${fmt(mx)} (expected ≤ ${fmt(e.max_db)})`);
  }
  const shape = describeResponse(resp);
  const detail = `${shape}; ${fmt(at1k)} at 1 kHz, latency ${lag} frames (${r2((lag / SR) * 1000)} ms), coherence ${r2(coh)}${coh < 0.7 ? ' (time-varying or nonlinear: the curve is approximate)' : ''}`;
  if (bad.length) return { id: 'response', status: 'fail', value: bad.length === 1 ? bad[0]! : `${bad.length} bands off`, detail: `${bad.join('; ')}. ${detail}`, hint: 'Check filter coefficients and their units (Hz vs normalised), the resonance range and any gain compensation.' };
  if (top < -60) return { id: 'response', status: 'fail', value: 'silent', detail: `passes almost nothing (${fmt(top)} at best). ${detail}`, hint: 'Effects read ctx.input and must write to out; check the indexing (offset + i) * 2.' };
  if (top > 12) return { id: 'response', status: 'warn', value: `peak ${fmt(top)}`, detail: `boosts up to ${fmt(top)} at ${resp.hz[resp.db.indexOf(top)]} Hz. ${detail}`, hint: 'A narrow peak that high usually means resonance or feedback without gain compensation.' };
  return pass('response', fmt(at1k), detail);
}

/** A few words for a magnitude curve: flat, low-pass at…, high-pass at…, band-pass, notch. */
export function describeResponse(r: Response): string {
  const ref = Math.max(...r.db);
  const pass3 = r.db.map((d) => d >= ref - 3);
  const lo = pass3.indexOf(true), hi = pass3.lastIndexOf(true);
  const spread = ref - Math.min(...r.db);
  if (spread <= 1.5) return 'flat';
  const loHz = r.hz[lo]!, hiHz = r.hz[hi]!;
  const lp = hi < r.hz.length - 1, hp = lo > 0;
  const k = (f: number) => (f >= 1000 ? `${r1(f / 1000)} kHz` : `${f} Hz`);
  if (lp && hp) return `band-pass ${k(loHz)}–${k(hiHz)}`;
  if (lp) return `low-pass, −3 dB at ${k(hiHz)}`;
  if (hp) return `high-pass, −3 dB at ${k(loHz)}`;
  return `shaped (${r1(spread)} dB of tilt or notch)`;
}

// ---------------------------------------------------------------- shared checks

function dcCheck([l, r]: [number, number], where: string): Check {
  const worst = Math.max(Math.abs(l), Math.abs(r));
  const value = `${r1(dbOf(worst))} dBFS`;
  const detail = `mean ${r3(l * 1000) / 1000} L, ${r3(r * 1000) / 1000} R during ${where}`;
  if (worst > 0.01) return { id: 'dc', status: 'fail', value, detail, hint: 'Remove the offset: a DC blocker (y = x − x1 + 0.995·y1) after asymmetric shaping, and keep oscillators centred (a 0..1 phase must become −1..1).' };
  if (worst > 0.003) return { id: 'dc', status: 'warn', value, detail, hint: 'A small offset eats headroom and thumps when it starts or stops: add a DC blocker.' };
  return pass('dc', worst === 0 ? 'none' : value, detail);
}

function levelCheck(peak: number, what: string): Check {
  if (peak > 4) return { id: 'level', status: 'fail', value: fmt(dbOf(peak)), detail: `peaks at ${r2(peak)} with ${what}: the studio refuses anything over 4`, hint: 'Scale the output down (voices summed need about 1/√N) and softclip the end of the chain.' };
  if (peak > 1) return { id: 'level', status: 'warn', value: fmt(dbOf(peak)), detail: `peaks at ${r2(peak)} (${fmt(dbOf(peak))} over full scale) with ${what}`, hint: 'Keep |x| ≤ 1 in normal use: lower the output gain or the per-voice level.' };
  return pass('level', `${fmt(dbOf(peak))}`, `peak ${r2(peak)} with ${what}`);
}

/**
 * Stability: the module at every parameter's min and max (one at a time), all at min, all at max and three
 * seeded random settings, pushed hard (a loud chord, or loud noise, an impulse and a low sine). It fails on
 * NaN/Infinity, on output over 4, and on output that keeps growing; it warns when an effect does not settle after
 * its input stops.
 */
async function stability(runs: Runs, h: Hello): Promise<Check> {
  const settings: [string, Record<string, number>][] = [];
  const val = (p: ParamSpec, t: number) => (p.options ? Math.round(t * (p.options.length - 1)) : p.min + (p.max - p.min) * t);
  for (const p of h.params) { settings.push([`${p.name} at min`, { [p.id]: val(p, 0) }], [`${p.name} at max`, { [p.id]: val(p, 1) }]); }
  if (h.params.length > 1) {
    settings.push(['every param at min', Object.fromEntries(h.params.map((p) => [p.id, val(p, 0)]))]);
    settings.push(['every param at max', Object.fromEntries(h.params.map((p) => [p.id, val(p, 1)]))]);
  }
  let seed = 0x1234567;
  const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; };
  for (let i = 0; i < 3 && h.params.length; i++) settings.push([`random setting ${i + 1}`, Object.fromEntries(h.params.map((p) => [p.id, val(p, rnd())]))]);
  if (!settings.length) settings.push(['defaults', {}]);
  const drum = !!h.voices?.length;
  const len = S(1.2), stop = S(0.6);
  // Effects: loud noise with a low sine under it, steady until `stop` (so growth is the module's, not the input's), and a full-scale impulse.
  const input = h.role === 'effect' ? mix(noise(len, 0.5, 0, stop), sine(len, 60, 0.45, 0, stop)) : undefined;
  if (input) { input[S(0.35) * 2] = 1; input[S(0.35) * 2 + 1] = 1; }
  const notes = drum ? h.voices!.map((_, i) => 36 + i) : [36, 48, 55, 60, 64, 67, 84];
  const events: DeviceEvent[] = h.role === 'instrument' ? notes.flatMap((n) => [ON(0, n, 1), OFF(stop, n)]) : [];
  const problems: { what: string; st: Status; at?: number }[] = [];
  for (const [label, params] of settings) {
    let r: Played;
    try { r = await runs.play('stability', { frames: len, events, input, params }); } catch (e) {
      problems.push({ what: `${label}: the module threw (${e instanceof Error ? e.message : String(e)})`, st: 'fail' });
      continue;
    }
    const bad = firstNonFinite(r.pcm);
    if (bad >= 0) { problems.push({ what: `${label}: NaN or Infinity at ${ms(bad >> 1)} ms`, st: 'fail', at: bad >> 1 }); continue; }
    const pk = peakOf(r.pcm);
    if (pk > 4) { problems.push({ what: `${label}: peak ${r2(pk)} (over 4, refused)`, st: 'fail' }); continue; }
    const x = mono(r.pcm);
    const early = rmsOf(x, S(0.05), S(0.2)), late = rmsOf(x, stop - S(0.15), stop);
    if (early > 0 && late > early * 10 && late > 0.05) { problems.push({ what: `${label}: keeps growing (${fmt(dbOf(late / early))} in 0.4 s)`, st: 'fail' }); continue; }
    if (h.role === 'effect') {
      const settle = rmsOf(x, len - S(0.1), len), ref = rmsOf(x, stop - S(0.1), stop);
      if (ref > 0 && settle > ref * 0.5 && settle > 0.01) problems.push({ what: `${label}: still ${fmt(dbOf(settle))} RMS 0.5 s after the input stopped (self-oscillates)`, st: 'warn' });
    }
  }
  if (!problems.length) return pass('stability', `${settings.length} settings`, `finite, bounded and settling at ${settings.length} settings (every param at min and max, all min, all max, random)`);
  const st: Status = problems.some((p) => p.st === 'fail') ? 'fail' : 'warn';
  const shown = problems.filter((p) => p.st === st);
  return {
    id: 'stability', status: st, value: `${shown.length} of ${settings.length}`, detail: shown.slice(0, 4).map((p) => p.what).join('; ') + (shown.length > 4 ? `; and ${shown.length - 4} more` : ''),
    hint: 'Clamp resonance and feedback below 1 (and the SVF res below 0.98), keep filter cutoffs under ~0.45·sampleRate, guard divisions and logs, and softclip inside feedback loops.',
    at: shown.slice(0, 8).map((p) => ({ ms: p.at !== undefined ? ms(p.at) : 0, what: p.what })),
  };
}

/** Determinism (two instances, same input, same output) and block-size invariance (4096 vs 333 frames per call). */
async function sameness(runs: Runs, open: Opener, h: Hello, want: (id: CheckId) => boolean): Promise<Check[]> {
  const len = S(1.2);
  const plan = h.role === 'instrument'
    ? { frames: len, events: [ON(S(0.05), 60), ON(S(0.2), 64, 0.6), OFF(S(0.7), 60), OFF(S(0.8), 64), ...h.params.slice(0, 4).map((p, i): DeviceEvent => ({ t: S(0.3) + i * 1000, kind: 'param', id: p.id, value: p.options ? 0 : (p.min + p.max) / 2 }))] }
    : { frames: len, input: mix(noise(len, 0.3, 0, S(0.8)), sine(len, 440, 0.3)) };
  const a = await runs.play('sameness', plan);
  const out: Check[] = [];
  const diff = (x: Float32Array, y: Float32Array) => { for (let i = 0; i < x.length; i++) if (Math.abs(x[i]! - y[i]!) > 1e-6) return i >> 1; return -1; };
  let random = false;
  if (want('determinism') || want('blocks')) {
    const d2 = await open();
    try {
      const b = await play(d2, { ...plan, params: runs.base });
      const at = diff(a.pcm, b.pcm);
      random = at >= 0;
      if (want('determinism')) out.push(at < 0
        ? pass('determinism', 'identical', 'two instances given the same input render the same samples')
        : { id: 'determinism', status: 'fail', value: `differs at ${ms(at)} ms`, detail: `two fresh instances given the same input differ from frame ${at}`, hint: 'Use wubl.Noise (seeded) instead of Math.random(), never read the clock, and keep all state inside create() (nothing at module scope).', at: [{ ms: ms(at), what: 'first different sample' }] });
    } finally { d2.close(); }
  }
  if (want('blocks') && random) out.push({ id: 'blocks', status: 'info', value: 'untestable', detail: 'not deterministic, so a change with block size cannot be told apart from randomness: fix determinism first' });
  else if (want('blocks')) {
    const b = await runs.play('sameness', { ...plan, block: 333 });
    const at = diff(a.pcm, b.pcm);
    out.push(at < 0
      ? pass('blocks', 'identical', 'the same output whether rendered in 4096- or 333-frame calls')
      : { id: 'blocks', status: 'fail', value: `differs at ${ms(at)} ms`, detail: `rendering in 333-frame calls instead of ${BIG} changes the output from frame ${at}${at % 333 === 0 || at % BIG === 0 ? ' (a call boundary)' : ''}`, hint: 'Something is reset or recomputed per render call: keep state across calls, index out with (offset + i), and update smoothers per sample, not per call.', at: [{ ms: ms(at), what: 'first different sample' }] });
  }
  return out;
}

function cpuOf(runs: Runs): Report['cpu'] {
  const scenarios: Record<string, number | null> = {};
  let worst: string | null = null, worstV = -1, known = true, total = 0, frames = 0;
  for (const [name, c] of runs.cpu) {
    const v = c.known ? r3((c.ms / c.frames) * 512) : null;
    scenarios[name] = v;
    if (!c.known) known = false;
    else { total += c.ms; frames += c.frames; if (v! > worstV) { worstV = v!; worst = name; } }
  }
  return { ms_per_block: known && frames ? r3((total / frames) * 512) : null, worst, scenarios };
}

function cpuCheck(cpu: Report['cpu']): Check {
  if (cpu.ms_per_block === null) return { id: 'cpu', status: 'info', value: 'not reported', detail: 'this module\'s runtime does not report render time (built before the workbench); use profile_module' };
  const worst = cpu.scenarios[cpu.worst!] ?? cpu.ms_per_block;
  const detail = `${cpu.ms_per_block} ms per 512-frame block on average, ${worst} ms in the heaviest test (${cpu.worst}); the studio's budget is 1.5 ms per module`;
  if (worst > 1.5) return { id: 'cpu', status: 'fail', value: `${worst} ms`, detail, hint: 'Profile it with profile_module. Usual costs: per-sample Math.pow/exp/tan (compute coefficients per block or when a param changes), too many voices, allocation in render, and denormals in silent tails.' };
  if (worst > 0.75) return { id: 'cpu', status: 'warn', value: `${worst} ms`, detail, hint: 'Half the budget: fine alone, heavy in a full session. profile_module shows where it grows.' };
  return pass('cpu', `${worst} ms`, detail);
}

/** A compact spectrum for pictures and the UI: peak amplitude in dBFS at 64 log-spaced points, 20 Hz–20 kHz. */
function spectrumOf(spec: Float64Array, n: number): { hz: number[]; db: number[] } {
  const pts = 96, hz: number[] = [], db: number[] = [];
  for (let i = 0; i < pts; i++) {
    const lo = 20 * 1000 ** (i / pts), hi = 20 * 1000 ** ((i + 1) / pts);
    const k0 = Math.max(1, Math.floor((lo * n) / SR)), k1 = Math.max(k0, Math.min(spec.length - 1, Math.ceil((hi * n) / SR)));
    let m = 0;
    for (let k = k0; k <= k1; k++) m = Math.max(m, spec[k]!);
    hz.push(Math.round(Math.sqrt(lo * hi))); db.push(r1(Math.max(-140, dbOf(m))));
  }
  return { hz, db };
}

export { decayFrames };
