/**
 * Compact composition: write_pattern compiles drum grids, Euclidean rhythms, chord symbols and Roman numerals
 * (voiced, voice-led, strummed, arpeggiated), scale-degree melodies, swing, ratchets, flams, ghost notes and seeded
 * humanising into a clip's notes; transform_notes edits selected notes in place (or into another slot) without
 * rewriting the clip. Everything ends as ordinary notes the musician can edit (music/pattern.ts, music/transform.ts).
 */
import { MAX_CLIP_BARS, meterBar, SCENES, TICKS_PER_BAR, MAX_TRACKS, type Note } from '@wubl/engine';
import type { Store } from '../state.svelte.ts';
import { compilePattern } from '../music/pattern.ts';
import { PatternError, noteName } from '../music/theory.ts';
import { transformNotes } from '../music/transform.ts';
import { applyNoteFx } from '../music/notefx.ts';
import { intIn, obj, oneOf, opt, slot0, ToolError, track0, type AgentTool } from './args.ts';

const T = { type: 'integer', minimum: 1, maximum: MAX_TRACKS };
const S = { type: 'integer', minimum: 1, maximum: SCENES };
const OWN = new Set(['track', 'slot', 'mode', 'name', 'fx', 'articulation']);
const SPEC_KEYS = ['grid', 'bars', 'pattern', 'euclid', 'velocity', 'chords', 'roman', 'key', 'duration', 'durations', 'voicing', 'voice_leading', 'register', 'bass', 'strum_ms', 'rhythm', 'arp', 'melody', 'octave', 'notes', 'swing', 'humanise', 'probability', 'seed', 'transpose'];

function helloAt(store: Store, track: number) {
  const inst = store.project.tracks[track]?.instrument;
  if (!inst) return undefined;
  return store.hello(inst) ?? store.studio.helloOfKind(inst.kind);
}

function voicesOf(store: Store, track: number): readonly string[] | undefined {
  return helloAt(store, track)?.voices;
}

/** A short picture of what was written: per pitch (or voice), how many notes. */
function written(notes: readonly Note[], voices?: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const n of notes) {
    const k = voices && n.pitch >= 36 && n.pitch < 36 + voices.length ? voices[n.pitch - 36]! : noteName(n.pitch);
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

function compileErr<T>(f: () => T): T {
  try { return f(); } catch (e) { if (e instanceof PatternError) throw new ToolError(e.message); throw e; }
}

export const COMPOSE_TOOLS: readonly AgentTool[] = [
  {
    name: 'write_pattern',
    description: [
      'Write a clip from compact musical notation instead of a note list; it compiles to ordinary notes the musician can edit (read_clip shows them). track, slot; mode replace (default: the clip becomes this), merge (adds to the notes there) or replace_rows (replaces only the pitches/voices this pattern writes, e.g. just the hats); name. Uses the clip’s meter when set (write_clip can set it).',
      'Drums / steps: grid (steps per bar: 4, 8, 12, 16, 24, 32; default 16 in 4/4, custom 1–64 in other meters), bars, pattern: { "KICK": "X... ..x. X... ..x.", "SNARE": ".... X...", "CH": "x.x. x.xx" } (rows are the module\'s voice names, a MIDI number or a note name; a shorter row repeats). X accent, x hit, o ghost, 1–9 velocity 0.1–0.9, . or - rest, _ tie, r ratchet (2), R (3), f flam, ? 50% (seeded); spaces and | are ignored. euclid: { "RIM": [5, 16, 2] } (hits, steps, rotate). velocity: { accent, normal, ghost }.',
      'Chords: chords ["F#m9", "Dmaj7", "Aadd9", "E6", "C/E"] or roman ["ii7", "V7", "Imaj7", "bVII"] with key ("F# minor"); duration ("1 bar", "2 beats" or beats) or durations [beats…]; voicing close | open | drop2 | spread; voice_leading smooth (default) | none; register [lo, hi]; bass true adds the root below; strum_ms; rhythm "x.x. x..." re-strikes the chord on hits; arp { mode up | down | updown | random | chord, rate 8 | 16 | …, octaves, gate }.',
      'Melody: melody "1 2 3 5 | 6 - 5 3" (scale degrees with b/#, \' up an octave, , down; . rest, - hold; or note names like A4) with key, octave (4), grid (8).',
      'All kinds: swing 50–75 (%, baked into the notes; leave the project swing at 0 when using it), humanise { timing_ms, velocity, seed }, probability (keep chance), seed, transpose. The same seed gives the same notes.',
      'Per-note values (any kind): fx { "NOTE FX ID or NAME": values, "p:PARAM": values } sets the instrument\'s note fx (describe_module note_fx, e.g. an articulation, a slide, an accent) or locks a param on the notes written; articulation "legato . staccato" is the same for the instrument\'s articulation note fx (describe_module performance.articulation_fx). A number sets every note; a string ("legato . staccato | pizz") or a list gives one value per onset (notes starting together share one), in time order, repeating when shorter; . or null leaves one without a value; option names stand for their index. read_clip shows them on each note.',
    ].join('\n'),
    inputSchema: {
      type: 'object',
      properties: {
        track: T, slot: S, mode: { type: 'string', enum: ['replace', 'merge', 'replace_rows'] }, name: { type: 'string', maxLength: 24 },
        grid: { type: 'integer' }, bars: { type: 'integer', minimum: 1, maximum: MAX_CLIP_BARS }, pattern: { type: 'object' }, euclid: { type: 'object' }, velocity: { type: ['object', 'number'] },
        chords: { type: 'array', items: { type: 'string' } }, roman: { type: 'array', items: { type: 'string' } }, key: { type: 'string' }, duration: { type: ['string', 'number'] }, durations: { type: 'array', items: { type: 'number' } },
        voicing: { type: 'string' }, voice_leading: { type: 'string' }, register: { type: 'array', items: { type: 'integer' } }, bass: { type: 'boolean' }, strum_ms: { type: 'number' }, rhythm: { type: 'string' }, arp: { type: 'object' },
        melody: { type: 'string' }, octave: { type: 'integer' }, notes: { type: 'string' },
        swing: { type: 'number' }, humanise: { type: 'object' }, probability: { type: 'number' }, seed: { type: 'integer' }, transpose: { type: 'integer' },
        fx: { type: 'object', additionalProperties: { type: ['number', 'string', 'array'] } }, articulation: { type: ['string', 'array'] },
      },
      required: ['track', 'slot'],
      additionalProperties: false,
    },
    run(store, a) {
      const track = track0(a.track), slot = slot0(a.slot);
      const mode = opt(a.mode, (v) => oneOf(v, ['replace', 'merge', 'replace_rows'] as const, 'mode')) ?? 'replace';
      const spec = Object.fromEntries(Object.entries(a).filter(([k]) => !OWN.has(k)));
      const unknown = Object.keys(spec).filter((k) => !SPEC_KEYS.includes(k));
      if (unknown.length) throw new ToolError(`unknown field ${unknown.join(', ')}`);
      const voices = voicesOf(store, track);
      const existing = store.project.tracks[track]!.slots[slot];
      const barTicks = existing?.meter ? meterBar(existing.meter) : TICKS_PER_BAR;
      const r = compileErr(() => compilePattern(spec, { voices, bpm: store.project.bpm, barTicks, ...(existing && !a.bars && mode !== 'replace' ? { bars: Math.max(1, Math.ceil(existing.lengthTicks / barTicks)) } : {}) }));
      let fxSet: Record<string, number> | undefined;
      let withFx = r.notes;
      if (a.fx !== undefined || a.articulation !== undefined) {
        const h = helloAt(store, track);
        if (!store.project.tracks[track]!.instrument) throw new ToolError(`track ${track + 1} has no instrument to take note fx`);
        if (!h) throw new ToolError('the instrument has not started yet: try again in a moment');
        const done = compileErr(() => applyNoteFx(r.notes, { fx: a.fx, articulation: a.articulation }, { noteFx: h.noteFx ?? [], params: h.params, articulationFx: h.performance?.articulationFx, name: h.name }));
        withFx = done.notes; fxSet = done.set;
      }
      const barsNow = existing ? existing.lengthTicks / barTicks : 0;
      const bars = mode === 'replace' ? r.bars : Math.max(barsNow, r.bars);
      if (!existing) store.createClip(track, slot, bars);
      else if (bars !== barsNow) store.setClipBarsAt(track, slot, bars);
      const pitches = new Set(r.notes.map((n) => n.pitch));
      store.setClipNotes(track, slot, (old) => {
        const keep = mode === 'replace' ? [] : mode === 'merge' ? old : old.filter((n) => !pitches.has(n.pitch));
        return [...keep, ...withFx].sort((x, y) => x.tick - y.tick || x.pitch - y.pitch);
      });
      if (typeof a.name === 'string' && a.name.trim()) { store.select({ track, scene: slot }); store.renameClip(a.name.trim().slice(0, 24)); }
      const c = store.project.tracks[track]!.slots[slot]!;
      return { ok: true, track: track + 1, slot: slot + 1, clip: c.name, bars: c.lengthTicks / barTicks, notes: c.notes.length, written: written(r.notes, voices), ...(fxSet ? { fx: fxSet } : {}), ...(r.warnings.length ? { warnings: r.warnings } : {}) };
    },
  },
  {
    name: 'transform_notes',
    description: [
      'Edit some notes of a clip without rewriting it. track, slot; select (all must match; none = every note): pitch (number, note name like "F#2", or a drum voice name like "CH"; or a list), pitch_range [lo, hi], bars [from, to], beats [from, to] (beat within the bar, 1-based), step_of_bar [1–16…], offbeat / downbeat true, every n (+ offset: every n-th selected note), velocity_range [lo, hi], top_note / bottom_note (of chords), chance (seeded).',
      'ops, applied in order to the selected notes, each one object with op and its fields, e.g. [{ "op": "velocity", "multiply": 0.7 }, { "op": "delete" }]: velocity {multiply, add, set, min, max}; shift {beats | ms | ticks}; length {multiply | set_beats | legato}; transpose {semitones | octaves | scale_steps + key}; fit_scale {key, mode nearest | up | down}; quantise {grid 4|8|16|32, triplet, strength 0..1}; humanise {timing_ms, velocity, seed}; swing {amount 50–75, grid 16|8}; invert {axis}; retrograde {}; strum {ms, direction up | down | alternate}; thin {keep 0..1, protect_accents, seed}; ratchet {count 2–4}; delete {}; duplicate {beats}; variation {amount 0..1, seed, keep_rhythm, scale}; groove_match {reference: {track, slot}, strength, window_beats}; voice_lead {register}.',
      'to_slot writes the result into another (empty or replaced) slot and leaves the original as it was: try a variation without losing the source. seed makes random ops repeatable. Answers with how many notes changed and a summary.',
    ].join('\n'),
    inputSchema: obj({ track: T, slot: S, select: { type: 'object' }, ops: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'object' } }, to_slot: S, seed: { type: 'integer' }, name: { type: 'string', maxLength: 24 } }, ['track', 'slot', 'ops']),
    run(store, a) {
      const track = track0(a.track), slot = slot0(a.slot);
      const c = store.project.tracks[track]!.slots[slot];
      if (!c) throw new ToolError(`track ${track + 1} slot ${slot + 1} is empty`);
      if (!Array.isArray(a.ops)) throw new ToolError('ops must be a list of { op, … }');
      // groove_match names its reference clip; the transform takes notes.
      const ops = a.ops.map((o, i) => {
        if (!o || typeof o !== 'object' || Array.isArray(o)) throw new ToolError(`ops[${i}] must be an object with op`);
        const op = o as Record<string, unknown>;
        if (op.op !== 'groove_match') return op;
        const ref = op.reference as Record<string, unknown> | undefined;
        if (!ref || typeof ref !== 'object' || Array.isArray(ref)) throw new ToolError('groove_match.reference is { track, slot }');
        const rc = store.project.tracks[track0(ref.track)]!.slots[slot0(ref.slot)];
        if (!rc) throw new ToolError('groove_match.reference is an empty slot');
        return { ...op, reference: rc.notes };
      });
      const r = compileErr(() => transformNotes(c.notes, { ...(a.select !== undefined ? { select: a.select } : {}), ops } as unknown as Parameters<typeof transformNotes>[1], {
        bpm: store.project.bpm, lengthTicks: c.lengthTicks, voices: voicesOf(store, track), ...(a.seed !== undefined ? { seed: intIn(a.seed, -2147483648, 2147483647, 'seed') } : {}),
      }));
      const to = opt(a.to_slot, slot0);
      if (to !== undefined && to !== slot) {
        const dst = store.project.tracks[track]!.slots[to];
        if (!dst) store.createClip(track, to);
        const base = store.project.tracks[track]!.slots[to]!;
        const { meter: _meter, ...other } = base;
        store.setClip(track, to, { ...other, ...(c.meter ? { meter: c.meter } : {}), lengthTicks: c.lengthTicks, notes: r.notes });
        store.select({ track, scene: to });
        store.renameClip((typeof a.name === 'string' && a.name.trim() ? a.name.trim() : `${c.name.slice(0, 20)} V`).slice(0, 24));
      } else {
        store.setClipNotes(track, slot, () => r.notes);
        if (typeof a.name === 'string' && a.name.trim()) { store.select({ track, scene: slot }); store.renameClip(a.name.trim().slice(0, 24)); }
      }
      return { ok: true, track: track + 1, slot: (to ?? slot) + 1, changed: r.changed, notes: r.notes.length, summary: r.summary, ...(to !== undefined && to !== slot ? { from_slot: slot + 1 } : {}) };
    },
  },
];

