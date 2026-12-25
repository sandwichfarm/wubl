// LI-001 §13 in the studio (protocol 0.6): describe_module's performance section, check_performance, reports kept
// per module and placed by bar and beat, render_preview's note on infeasible and limited entries, and write_pattern's
// per-note values. The REPORTER fixture (test/fixtures/reporter-module.js) emits every report kind.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyProject, PPQ, TICKS_PER_BAR, type Note, type Project } from '@wubl/engine';
import { checkHello, type Hello } from '@wubl/protocol';
import type { DeviceDefinition } from '../../../packages/device/src/index.ts';
import { checkDevice } from '../../../packages/device/src/conformance.ts';
import * as sdk from '../../../packages/device/src/index.ts';
import { codeOpener } from './bench-driver.ts';
import { bindProject, ToolError } from '../src/agent/args.ts';
import { TOOLS } from '../src/agent/tools.ts';
import { checkClip, clipEvents, performanceOut, reportOut } from '../src/agent/tools-performance.ts';
import { performanceNote } from '../src/agent/tools-ears.ts';
import { acceptReport, barBeat, PerformanceLog, placeByBars, summariseInferred, KEEP_ENTRIES } from '../src/audio/reports.ts';
import { applyNoteFx } from '../src/music/notefx.ts';
import { PatternError } from '../src/music/theory.ts';

const CODE = readFileSync(join(import.meta.dirname, 'fixtures/reporter-module.js'), 'utf8');
const BAR = TICKS_PER_BAR;

function definition(): DeviceDefinition {
  let def: DeviceDefinition | null = null;
  new Function('wubl', CODE)({ ...sdk, runDevice: (d: DeviceDefinition) => { def = d; } });
  return def!;
}
const HELLO = (() => { const h = checkHello(sdk.createDeviceCore(definition(), () => {}).hello); if (typeof h === 'string') throw new Error(h); return h; })();
const tool = (name: string) => TOOLS.find((t) => t.name === name)!;

/** A project whose track 1 plays REPORTER with one clip in slot 1. */
function song(notes: Note[], params: Record<string, number> = {}, bars = 2): Project {
  const p = emptyProject('t');
  return {
    ...p, bpm: 120,
    tracks: p.tracks.map((t, i) => (i === 0 ? { ...t, instrument: { id: 'rep', kind: 'sha256:reporter', params }, slots: t.slots.map((c, s) => (s === 0 ? { id: 'c1', name: 'PHRASE', lengthTicks: bars * BAR, notes } : c)) } : t)),
  };
}
const n = (beat: number, pitch: number, dur = 0.5, vel = 0.8, fx?: Note['fx']): Note => ({ tick: Math.round(beat * PPQ), dur: Math.round(dur * PPQ), pitch, vel, ...(fx ? { fx } : {}) });

/** The store as the tools see it: the project, REPORTER's hello, its reports, and a quarantine that is the device core. */
function standIn(p: Project, hello: Hello | null = HELLO) {
  let closed = 0;
  const s = {
    project: p,
    paramValue: (ref: { params: Record<string, number> }, spec: { id: string; default: number }) => ref.params[spec.id] ?? spec.default,
    hello: () => hello,
    moduleBytes: async () => ({ address: 'sha256:reporter', html: '', title: 'REPORTER', hash: 'reporter' }),
    studio: {
      helloOfKind: () => hello ?? undefined,
      deviceInfo: () => undefined,
      reports: new PerformanceLog(),
      benchDriver: async () => { const d = await codeOpener(CODE)(); return { ...d, close: () => { closed++; } }; },
    },
    get closed() { return closed; },
    createClip(track: number, slot: number, bars: number) { s.project = { ...s.project, tracks: s.project.tracks.map((t, i) => (i === track ? { ...t, slots: t.slots.map((c, j) => (j === slot ? { id: 'new', name: 'NEW', lengthTicks: bars * BAR, notes: [] } : c)) } : t)) }; },
    setClipBarsAt(track: number, slot: number, bars: number) { s.project = { ...s.project, tracks: s.project.tracks.map((t, i) => (i === track ? { ...t, slots: t.slots.map((c, j) => (j === slot && c ? { ...c, lengthTicks: bars * BAR } : c)) } : t)) }; },
    setClipNotes(track: number, slot: number, f: (old: readonly Note[]) => Note[]) { s.project = { ...s.project, tracks: s.project.tracks.map((t, i) => (i === track ? { ...t, slots: t.slots.map((c, j) => (j === slot && c ? { ...c, notes: f(c.notes) } : c)) } : t)) }; },
    setClip(track: number, slot: number, clip: NonNullable<Project['tracks'][number]['slots'][number]>) {
      s.project = { ...s.project, tracks: s.project.tracks.map((t, i) => i === track
        ? { ...t, slots: t.slots.map((c, j) => j === slot ? clip : c) } : t) };
    },
    select() {}, renameClip() {},
  };
  bindProject(() => s.project);
  return s;
}

describe('the REPORTER fixture', () => {
  it('declares performance and reports and passes conformance with the report checks', () => {
    expect(HELLO.reports).toBe(true);
    expect(HELLO.performance?.articulationFx).toBe('art');
    const r = checkDevice(definition());
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });
});

describe('describe_module: the performance section (§13.1)', () => {
  it('is compact, lays the current model over the base and reads current values', () => {
    const small = performanceOut(HELLO, (id) => ({ model: 0, performer: 1, identity: 7 } as Record<string, number>)[id]);
    expect(small).toMatchObject({ model: 'Small', identity: 7, range: { lowest: 48, highest: 84, comfortable: [52, 79], names: 'C3–C6 (comfortable E3–G5)' }, performer: { mode: 'ASSIST', param: 'performer' }, polyphony: { physical: 3 }, articulation_fx: 'art', reports: true });
    const large = performanceOut(HELLO, (id) => ({ model: 1 } as Record<string, number>)[id]);
    expect(large).toMatchObject({ model: 'Large', range: { lowest: 36, highest: 72 }, polyphony: { physical: 4 } });
    expect(JSON.stringify(small).length).toBeLessThan(600);
  });

  it('describe_module returns note_fx and performance, and nothing new for an old module', async () => {
    const s = standIn(song([]));
    const d = await tool('describe_module').run(s as never, { track: 1, chain: 0 }) as Record<string, unknown>;
    expect(d.note_fx).toEqual([{ id: 'art', name: 'ART', min: 0, max: 3, default: 0, options: ['normal', 'legato', 'staccato', 'harmonic'] }]);
    expect((d.performance as { model: string }).model).toBe('Small');
    const old: Hello = { type: 'hello', protocol: '0.4.0', name: 'OLD', role: 'instrument', params: [{ id: 'x', name: 'X', min: 0, max: 1, default: 0 }], pages: [], encodings: ['f32'] };
    const o = await tool('describe_module').run(standIn(song([]), old) as never, { track: 1, chain: 0 }) as Record<string, unknown>;
    expect('performance' in o || 'note_fx' in o).toBe(false);
  });
});

describe('check_performance (§13.3)', () => {
  // Two bars, 120 bpm: a soft note, an overlap (legato), a note above C6, a harmonic below E3, then a 4-note chord.
  const PART = [
    n(0, 60, 0.5, 0.2), n(1, 62, 1.5), n(2, 64, 0.5), n(3, 90, 0.5),
    n(4, 50, 0.5, 0.8, [{ id: 'art', value: 3 }]),
    n(6, 60, 1), n(6, 64, 1), n(6, 67, 1), n(6, 72, 1),
  ];

  it('plays the events playback would send: note fx before the note-on, every note released', () => {
    const { events, end } = clipEvents(song(PART), 0, 0, HELLO);
    expect(end).toBe(2 * 2 * 48000);
    const fx = events.findIndex((e) => e.kind === 'fx');
    expect(events[fx]).toMatchObject({ kind: 'fx', note: 50, id: 'art', value: 3 });
    expect(events[fx + 1]).toMatchObject({ kind: 'on', note: 50, t: events[fx]!.t });
    expect(events.filter((e) => e.kind === 'on').length).toBe(PART.length);
    expect(events.filter((e) => e.kind === 'off').length).toBe(PART.length);
  });

  it('reports every kind in FREE (nothing adjusted), placed by bar and beat from the clip start', async () => {
    const d = await codeOpener(CODE)();
    const r = await checkClip(d, song(PART), 0, 0);
    expect(r.summary.infeasible).toBe(2);
    expect(r.summary.adjusted).toBe(0);
    expect(r.summary.limited).toBe(1);
    expect(r.summary.inferred).toBe(PART.length - 1);
    const inf = r.entries.find((e) => e.kind === 'infeasible')!;
    expect(inf).toMatchObject({ bar: 1, beat: 4, note: 90, clip: 'PHRASE' });
    expect(inf.suggestion).toMatch(/octave lower/);
    expect(r.entries.find((e) => e.kind === 'limited')).toMatchObject({ bar: 2, beat: 3 });
    expect(r.entries.some((e) => e.kind === 'inferred' && /legato/.test(e.detail))).toBe(true);
  });

  it('runs with the track\'s current params: ASSIST fixes the minor problem, HUMAN both', async () => {
    const assist = await checkClip(await codeOpener(CODE)(), song(PART, { performer: 1 }), 0, 0);
    expect(assist.summary).toMatchObject({ adjusted: 1, infeasible: 1 });
    expect(assist.entries.find((e) => e.kind === 'adjusted')).toMatchObject({ mode: 'ASSIST', bar: 2, beat: 1 });
    const human = await checkClip(await codeOpener(CODE)(), song(PART, { performer: 2 }), 0, 0);
    expect(human.summary).toMatchObject({ adjusted: 2, infeasible: 0 });
  });

  it('the tool answers with no audio, summarises inferred entries and keeps the report on the module', async () => {
    const s = standIn(song(PART));
    const out = await tool('check_performance').run(s as never, { track: 1, slot: 1 }) as Record<string, any>;
    expect(out).toMatchObject({ track: 1, slot: 1, clip: 'PHRASE', summary: { infeasible: 2, limited: 1 } });
    expect(out.entries.every((e: { kind: string }) => e.kind !== 'inferred')).toBe(true);
    expect(out.entries[0]).toMatchObject({ kind: 'infeasible', bar: 1, beat: 4, note: 'F#6' });
    expect(out.inferred.count).toBe(PART.length - 1);
    expect(out.inferred.most[0].count).toBeGreaterThan(1);
    expect(JSON.stringify(out)).not.toMatch(/pcm|audio|data:/);
    expect(s.closed).toBe(1);
    const all = await tool('check_performance').run(s as never, { track: 1, slot: 1, inferred: true }) as Record<string, any>;
    expect(all.entries.filter((e: { kind: string }) => e.kind === 'inferred').length).toBe(PART.length - 1);
    expect(all.inferred).toBeUndefined();
    // Without a slot: the latest report kept for the track's instrument.
    const kept = await tool('check_performance').run(s as never, { track: 1 }) as Record<string, any>;
    expect(kept).toMatchObject({ from: 'check', summary: { infeasible: 2 } });
  });

  it('says so for a module that does not report, and refuses empty or audio slots', async () => {
    const old: Hello = { ...HELLO, reports: undefined, performance: undefined } as unknown as Hello;
    expect(await tool('check_performance').run(standIn(song(PART), old) as never, { track: 1, slot: 1 })).toMatchObject({ reports: false });
    await expect(tool('check_performance').run(standIn(song(PART)) as never, { track: 1, slot: 2 })).rejects.toThrow(/empty/);
    await expect(tool('check_performance').run(standIn(song(PART)) as never, { track: 2, slot: 1 })).rejects.toThrow(/no instrument/);
  });

  it('does not clash with any other tool name', () => {
    expect(TOOLS.filter((t) => t.name === 'check_performance').length).toBe(1);
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
  });
});

describe('reports kept per module (§13.2)', () => {
  const e = (kind: 'inferred' | 'infeasible' | 'limited', detail = kind) => ({ kind, detail });
  it('the shell keeps reports only from a device that declared them', () => {
    const msg = { type: 'report', t0: 0, frames: 512, entries: [e('limited')], summary: { inferred: 0, adjusted: 0, infeasible: 0, limited: 1 }, dropped: 0 };
    expect(acceptReport(HELLO, msg)).not.toBeNull();
    expect(acceptReport({ ...HELLO, reports: undefined } as unknown as Hello, msg)).toBeNull();
    expect(acceptReport(null, msg)).toBeNull();
    expect(acceptReport(HELLO, { ...msg, t0: 'x' })).toBeNull();
  });

  it('a new run starts afresh; counts go on past the kept entries', () => {
    const log = new PerformanceLog();
    log.add('a', 0, 'play', [e('limited')], { inferred: 0, adjusted: 0, infeasible: 0, limited: 1 }, 0, { now: 1000 });
    log.add('a', 0, 'play', [e('limited')], { inferred: 0, adjusted: 0, infeasible: 0, limited: 1 }, 0, { now: 2000 });
    expect(log.get('a')!.summary.limited).toBe(2);
    log.add('a', 0, 'play', [e('infeasible')], { inferred: 0, adjusted: 0, infeasible: 1, limited: 0 }, 0, { now: 9000 });
    expect(log.get('a')!.summary).toMatchObject({ limited: 0, infeasible: 1 });
    log.add('a', 0, 'render', [e('limited')], { inferred: 0, adjusted: 0, infeasible: 0, limited: 1 }, 0, { now: 9001 });
    expect(log.get('a')!.source).toBe('render');
    const many = Array.from({ length: KEEP_ENTRIES + 5 }, () => e('inferred'));
    log.add('a', 0, 'check', many, { inferred: many.length, adjusted: 0, infeasible: 0, limited: 0 }, 0, { fresh: true });
    expect(log.get('a')!.entries.length).toBe(KEEP_ENTRIES);
    expect(log.get('a')!.dropped).toBe(5);
    log.prune(new Set());
    expect(log.get('a')).toBeUndefined();
  });

  it('places entries by bar and beat: song ticks, and a render\'s own bar lines', () => {
    expect(barBeat(0)).toEqual({ bar: 1, beat: 1 });
    expect(barBeat(BAR + 2.5 * PPQ)).toEqual({ bar: 2, beat: 3.5 });
    const bars = [0, 96000, 192000];
    const placed = placeByBars([{ kind: 'limited', detail: 'x', frame: 96000 + 36000 }, { kind: 'limited', detail: 'tail', frame: 200000 }, { kind: 'limited', detail: 'none' }], bars, 5);
    expect(placed.map((p) => [p.bar, p.beat])).toEqual([[6, 2.5], [7, 1.33], [undefined, undefined]]);
  });

  it('inferred entries summarise by what was inferred', () => {
    const s = summariseInferred([e('inferred', 'legato'), e('inferred', 'legato'), e('inferred', 'soft'), e('limited')]);
    expect(s).toEqual({ count: 3, most: [{ detail: 'legato', count: 2 }, { detail: 'soft', count: 1 }] });
    const out = reportOut([e('inferred', 'legato'), e('limited')], { inferred: 1, adjusted: 0, infeasible: 0, limited: 1 }, 0);
    expect(out.entries).toEqual([{ kind: 'limited', detail: 'limited' }]);
  });

  it('render_preview mentions infeasible and limited entries, and nothing when there are none', () => {
    const quiet = { performance: [{ chain: 0, slot: 0, name: 'CELLO', module: 'bow', summary: { inferred: 9, adjusted: 1, infeasible: 0, limited: 0 }, dropped: 0, entries: [] }] };
    expect(performanceNote(quiet)).toEqual({});
    expect(performanceNote({ performance: [] })).toEqual({});
    const loud = { performance: [{ ...quiet.performance[0]!, summary: { inferred: 9, adjusted: 1, infeasible: 2, limited: 0 }, entries: [{ kind: 'inferred' as const, detail: 'x', bar: 1, beat: 1 }, { kind: 'infeasible' as const, detail: 'too high', bar: 3, beat: 2, note: 90, suggestion: 'lower' }] }] };
    const out = performanceNote(loud) as { performance: { track: number; infeasible: number; first: unknown[] }[]; performance_note: string };
    expect(out.performance[0]).toMatchObject({ track: 1, infeasible: 2, limited: 0, adjusted: 1 });
    expect(out.performance[0]!.first).toEqual([{ kind: 'infeasible', bar: 3, beat: 2, note: 'F#6', detail: 'too high', suggestion: 'lower' }]);
    expect(out.performance_note).toMatch(/check_performance/);
  });
});

describe('write_pattern: per-note values (§13.5)', () => {
  const target = { noteFx: HELLO.noteFx!, params: HELLO.params, articulationFx: 'art', name: 'REPORTER' };
  const notes = [n(0, 60), n(0, 64), n(1, 62), n(2, 64), n(3, 65)];

  it('one value per onset (a chord shares one), repeating, with option names, rests and param locks', () => {
    const r = applyNoteFx(notes, { articulation: 'legato . staccato', fx: { 'p:level': 0.25 } }, target);
    const byId = (fx: Note['fx']) => Object.fromEntries((fx ?? []).map((f) => [f.id, f.value]));
    expect(r.notes.map((x) => byId(x.fx))).toEqual([
      { art: 1, 'p:level': 0.25 }, { art: 1, 'p:level': 0.25 }, { 'p:level': 0.25 }, { art: 2, 'p:level': 0.25 }, { art: 1, 'p:level': 0.25 },
    ]);
    expect(r.set).toEqual({ art: 4, 'p:level': 5 });
    expect(applyNoteFx(notes, { fx: { ART: [3, null] } }, target).set).toEqual({ art: 3 });
  });

  it('refuses unknown ids, names and values outside the range', () => {
    expect(() => applyNoteFx(notes, { fx: { VIB: 1 } }, target)).toThrow(/no such note fx; it has art \(ART\)/);
    expect(() => applyNoteFx(notes, { articulation: 'spiccato' }, target)).toThrow(/not one of normal, legato/);
    expect(() => applyNoteFx(notes, { fx: { art: 7 } }, target)).toThrow(/outside 0..3/);
    expect(() => applyNoteFx(notes, { fx: { 'p:nope': 1 } }, target)).toThrow(PatternError);
    expect(() => applyNoteFx(notes, { articulation: 'legato' }, { ...target, articulationFx: undefined })).toThrow(/articulation note fx/);
  });

  it('the tool writes them, read_clip shows them and write_clip keeps them', async () => {
    const s = standIn(song([]));
    const w = await tool('write_pattern').run(s as never, { track: 1, slot: 2, melody: '1 2 3 5 6 5 3 2', key: 'C major', octave: 4, articulation: 'legato . staccato harmonic' }) as Record<string, any>;
    expect(w.notes).toBe(8);
    expect(w.fx).toEqual({ art: 6 });
    const read = await tool('read_clip').run(s as never, { track: 1, slot: 2 }) as { notes: { fx?: Record<string, number> }[] };
    expect(read.notes.map((x) => x.fx?.art)).toEqual([1, undefined, 2, 3, 1, undefined, 2, 3]);
    await tool('write_clip').run(s as never, { track: 1, slot: 2, bars: 1, notes: read.notes });
    const again = await tool('read_clip').run(s as never, { track: 1, slot: 2 }) as { notes: { fx?: Record<string, number> }[] };
    expect(again.notes.map((x) => x.fx?.art)).toEqual([1, undefined, 2, 3, 1, undefined, 2, 3]);
    expect(() => tool('write_pattern').run(s as never, { track: 1, slot: 3, melody: '1 2', key: 'C major', fx: { VIB: 1 } })).toThrow(ToolError);
    expect(s.project.tracks[0]!.slots[2]).toBeNull();
  });
});
