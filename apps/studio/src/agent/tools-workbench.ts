/**
 * The module workbench: read a written module's source, patch it (a new version that takes the old one's place
 * on every track, params kept), and test, profile and analyse any module, or draft code not installed yet.
 * Tests run in a quarantine frame, never on a track: the module only ever sees the device protocol.
 */
import { isLocalKind, lineage } from '../modules.ts';
import { authorModule, draftSource, editableSource, FORMAT, instancePin, type Target } from './module-authoring.ts';
import { adoptFork, makeRevision } from './module-revisions.ts';
import type { Store } from '../state.svelte.ts';
import { testModule, CHECK_IDS, type CheckId, type Expect, type Report } from '../bench/suite.ts';
import { profileModule } from '../bench/profile.ts';
import { regression } from '../bench/regress.ts';
import { analyseModule, type AnalyseOptions, type Signal } from '../bench/analyse.ts';
import { compareModules } from '../bench/compare.ts';
import { comparisonAudio } from '../bench/audition.ts';
import { renderAttachment } from '../audio/render-worker.ts';
import { curvePng, wavePng } from '../bench/plot.ts';
import { lineDiff, type BenchVersion, type BenchView } from '../bench/view.ts';
import type { Opener } from '../bench/driver.ts';
import { toBase64 } from '../analysis/png.ts';
import { attach, intIn, numIn, obj, oneOf, opt, str, ToolError, type AgentTool, type Media } from './args.ts';
import { CHAIN_ARG, chain0, moduleIn } from './routing.ts';

const TARGET = {
  module: { type: 'string', description: 'a module value from list_modules' },
  track: CHAIN_ARG,
  chain: { type: 'integer', minimum: 0, maximum: 8, description: 'with track: 0 the instrument, 1–8 the effects' },
};
const DRAFT = {
  format: FORMAT,
  code: { type: 'string', description: 'module code to try without installing it (as for create_module)' },
  name: { type: 'string', maxLength: 24 },
};
const PARAMS = { type: 'object', additionalProperties: { type: 'number' }, description: 'param values to use instead of the defaults, by id' };
const ATTACH = { type: 'array', items: { type: 'string', enum: ['spectrum', 'response', 'waveform'] }, description: 'pictures to send back (PNG)' };

async function target(store: Store, a: Record<string, unknown>, draftOk: boolean): Promise<Target> {
  if (a.code !== undefined) {
    if (!draftOk) throw new ToolError('code is for trying a draft: to change a module, give module (or track and chain) and edits');
    const name = opt(a.name, (v) => str(v, 'name', 24))?.trim() || 'DRAFT';
    return { kind: 'draft', src: await draftSource(authorModule(name, a.code, a.format)) };
  }
  const position = a.track === undefined ? undefined : { track: chain0(a.track), slot: intIn(a.chain ?? 0, 0, 8, 'chain') };
  const ref = position && moduleIn(store.project, position.track, position.slot);
  const kind = ref?.kind ?? str(a.module, 'module (or track and chain)', 2000).trim();
  const src = await store.moduleBytes(kind, ref && instancePin(store, ref));
  if (!src) throw new ToolError(`no module "${kind}" here: call list_modules`);
  return { kind, src, ref, position };
}

const opener = (store: Store, t: Target): Opener => () => store.studio.benchDriver(t.src);

async function versionsOf(kind: string): Promise<{ number: number | null; list: BenchVersion[] }> {
  if (!isLocalKind(kind)) return { number: null, list: [] };
  const chain = await lineage(kind);
  const list = chain.map((v, i) => ({ version: chain.length - i, module: v.kind, ...(v.module.note ? { note: v.module.note } : {}), ...(v.module.at ? { at: v.module.at } : {}) }));
  return { number: chain.length || null, list };
}

/** Put a result in the BENCH pane (and switch the right pane there if it is on AUTO). */
async function show(store: Store, t: Target, role: 'instrument' | 'effect', patch: Partial<BenchView>): Promise<void> {
  const v = await versionsOf(t.kind);
  const keep = store.bench?.kind === t.kind ? store.bench : null;
  store.bench = { ...(keep ?? {}), kind: t.kind, title: t.src.title, role, version: v.number, versions: v.list, at: Date.now(), running: undefined, error: undefined, ...patch } as BenchView;
}

/** The test report, compact: one line per check, numbers rounded, curves only as pictures. */
function compact(r: Report, all: boolean) {
  const checks = r.checks.filter((c) => all || c.status !== 'pass').map((c) => ({ check: c.id, status: c.status, value: c.value, detail: c.detail, ...(c.hint ? { fix: c.hint } : {}), ...(c.at ? { at: c.at.slice(0, 4) } : {}) }));
  return {
    verdict: r.verdict, summary: r.summary,
    passed: r.checks.filter((c) => c.status === 'pass').map((c) => `${c.id} ${c.value}`),
    checks,
    cpu_ms_per_block: r.cpu.ms_per_block,
    ...(r.response ? { response: r.response.hz.map((hz, i) => [hz, r.response!.db[i]]).filter((_, i) => i % 3 === 0) } : {}),
    ...(r.aliasing?.length ? { aliasing: r.aliasing } : {}),
    rendered_s: r.rendered_s, took_ms: r.took_ms,
  };
}

const png = async (bytes: Promise<Uint8Array>, caption: string): Promise<Media> => ({ type: 'image', mime: 'image/png', data: toBase64(await bytes), caption });

function testOptions(a: Record<string, unknown>): { checks?: CheckId[]; params?: Record<string, number>; expect?: Expect[] } {
  const checks = opt(a.checks, (v) => {
    if (!Array.isArray(v) || !v.length) throw new ToolError(`checks must be a list of: ${CHECK_IDS.join(', ')}`);
    return v.map((c) => oneOf(c, CHECK_IDS, 'each check'));
  });
  const params = opt(a.params, paramsOf);
  const expect = opt(a.expect, (v) => {
    if (!Array.isArray(v)) throw new ToolError('expect must be a list of { hz: [lo, hi], min_db?, max_db? }');
    return v.map((e: Record<string, unknown>, i: number) => {
      if (!e || !Array.isArray(e.hz) || e.hz.length !== 2) throw new ToolError(`expect ${i + 1}: hz must be [lo, hi]`);
      return { hz: [numIn(e.hz[0], 10, 24000, 'hz'), numIn(e.hz[1], 10, 24000, 'hz')] as [number, number], ...(e.min_db !== undefined ? { min_db: numIn(e.min_db, -200, 60, 'min_db') } : {}), ...(e.max_db !== undefined ? { max_db: numIn(e.max_db, -200, 60, 'max_db') } : {}) };
    });
  });
  return { ...(checks ? { checks } : {}), ...(params ? { params } : {}), ...(expect ? { expect } : {}) };
}

function paramsOf(v: unknown): Record<string, number> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new ToolError('params must be an object of id → number');
  const out: Record<string, number> = {};
  for (const [k, x] of Object.entries(v)) { if (typeof x !== 'number' || !Number.isFinite(x)) throw new ToolError(`param ${k} must be a number`); out[k] = x; }
  return out;
}

async function runTest(store: Store, t: Target, opts: ReturnType<typeof testOptions>, before?: Report): Promise<Report> {
  const role = (store.studio.helloOfKind(t.src.address) ?? store.studio.helloOfKind(t.kind))?.role ?? 'instrument';
  await show(store, t, role, { running: 'testing' });
  try {
    const r = await testModule(opener(store, t), opts);
    await show(store, t, r.module.role, { test: r, ...(before ? { before } : {}) });
    return r;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await show(store, t, role, { error: msg });
    throw new ToolError(`the module failed under test: ${msg}`);
  }
}

/** A target at one of its versions (`v` undefined: as named). */
async function versioned(store: Store, t: Target, v: unknown): Promise<{ t: Target; base: Target; v: number | null } & Target> {
  const vs = await versionsOf(t.kind);
  if (v === undefined) return { ...t, t, base: t, v: vs.number };
  if (!vs.number) throw new ToolError(`${t.src.title} has no versions here (bundled or loaded): version applies to modules written with create_module`);
  const n = intIn(v, 1, vs.number, 'version');
  const kind = vs.list.find((x) => x.version === n)!.module;
  const src = await store.moduleBytes(kind);
  if (!src) throw new ToolError(`version ${n} of ${t.src.title} is not stored here any more`);
  const at: Target = { kind, src };
  return { ...at, t: at, base: t, v: n };
}

export const WORKBENCH_TOOLS: readonly AgentTool[] = [
  {
    name: 'get_module_source',
    description: 'Read exact FLOW HTML or historical Workbench JavaScript and version history by module, or track and chain. Use version to inspect an earlier revision, from_line and to_line to page through it. Signed source is read-only. Compiled and bundled modules need a separate source import.',
    inputSchema: obj({ ...TARGET, version: { type: 'integer', minimum: 1 }, from_line: { type: 'integer', minimum: 1 }, to_line: { type: 'integer', minimum: 1 } }),
    readOnly: true,
    async run(store, a) {
      const t = await target(store, a, false);
      const v = await versionsOf(t.kind);
      const selected = a.version === undefined ? t : (await versioned(store, t, a.version)).t;
      const { kind, src } = selected;
      const { code, format, local } = await editableSource(selected);
      const lines = code.split('\n');
      const from = opt(a.from_line, (x) => intIn(x, 1, lines.length, 'from_line')) ?? 1;
      const to = opt(a.to_line, (x) => intIn(x, from, lines.length, 'to_line')) ?? lines.length;
      return {
        module: kind, title: src.title, format, fork_only: !local, version: v.list.find((x) => x.module === kind)?.version ?? null, latest: v.number,
        versions: v.list.map((x) => ({ version: x.version, module: x.module, ...(x.note ? { note: x.note } : {}) })),
        lines: lines.length, ...(from !== 1 || to !== lines.length ? { from_line: from, to_line: to } : {}),
        code: lines.slice(from - 1, to).join('\n'),
      };
    },
  },
  {
    name: 'patch_module',
    description: 'Change a written module using exact edits or complete code. Keep the current format to replace every instance or use only_here. Use fork true to save a separate module without changing the song. To port historical or signed code, obtain consent and pass fork true, format "flow" and the complete HTML. Compare the fork before switching. In a separate call, give only track, chain and adopt_fork (its new id) to compare and request approval to switch that slot, retaining automation, params and MIDI maps. The original remains available.',
    inputSchema: obj({
      ...TARGET,
      format: FORMAT,
      adopt_fork: { type: 'string', description: 'a saved local FLOW HTML module id for an approved single-slot switch' },
      edits: { type: 'array', maxItems: 64, items: obj({ old_text: { type: 'string' }, new_text: { type: 'string' } }, ['old_text', 'new_text']) },
      code: { type: 'string', description: 'the whole new source, instead of edits' },
      name: { type: 'string', maxLength: 24 }, note: { type: 'string', maxLength: 200, description: 'what this change does, kept with the version' },
      only_here: { type: 'boolean' }, test: { type: 'boolean' },
      fork: { type: 'boolean', description: 'keep the result as a new module of its own (version 1 of a new line), installed but not put in place of this one' },
    }),
    consequential: true,
    async run(store, a, signal) {
      const { code: _code, ...rest } = a;
      const t = await target(store, rest, false);
      if (a.adopt_fork !== undefined) return adoptFork(store, t, a, signal);
      const before = store.bench?.kind === t.kind ? store.bench.test : undefined;
      const fromVersion = (await versionsOf(t.kind)).number;
      const { html, options, code, note, origin, onlyHere, fork } = await makeRevision(t, a, fromVersion, signal);
      const r = await store.loadBytes(html, { ...options, ...origin, place: false });
      if (!r.ok) return { ok: false, reason: r.reason, verdict: r.compatible ? 'a wubl module, but it failed the check' : 'not a wubl module', fix: 'nothing was changed: fix the edit and patch again' };
      const hello = store.studio.helloOfKind(r.kind);
      const swap = r.kind === t.kind || fork ? { swapped: 0, dropped: [] as string[] } : store.swapModule(t.kind, r.kind, hello?.params ?? [], onlyHere ? t.ref?.id : undefined);
      const diff = lineDiff(code, options.source);
      const nt: Target = { kind: r.kind, src: (await store.moduleBytes(r.kind))! };
      const version = (await versionsOf(r.kind)).number;
      const patch = { from: t.kind, fromVersion, ...diff, ...(note ? { note } : {}), swapped: swap.swapped };
      const out = {
        ok: true, module: r.kind, title: r.title, version, from_version: fromVersion, ...(fork ? { forked_from: t.kind } : {}), lines: `+${diff.added} −${diff.removed}`,
        swapped: swap.swapped, ...(swap.dropped.length ? { params_dropped: swap.dropped } : {}), peak: Math.round((r.peak ?? 0) * 1000) / 1000,
      };
      if (a.test === false) { await show(store, nt, r.role, { patch }); return out; }
      const rep = await runTest(store, nt, {}, before);
      await show(store, nt, r.role, { test: rep, patch, ...(before ? { before } : {}) });
      const was = before ? new Map(before.checks.map((c) => [c.id, c.status])) : null;
      return {
        ...out,
        test: compact(rep, false),
        ...(was ? { changed: rep.checks.filter((c) => was.get(c.id) !== c.status).map((c) => `${c.id}: ${was.get(c.id) ?? '—'} → ${c.status}`) } : {}),
      };
    },
  },
  {
    name: 'test_module',
    description: `Test a module automatically in quarantine (never on a track): exact silence before notes and after panic, DC offset, clicks (note on/off, voice steals, every parameter jumping), aliasing (high notes, or loud high sines through an effect), tuning, an effect's frequency response (and that MIX 0 is dry), stability at every parameter's min and max and random settings, peak level, CPU per block, determinism and block-size invariance. Each check: pass / warn / fail, a number, and how to fix it. Give module, track and chain, or code (a draft). checks runs a subset (${CHECK_IDS.join(', ')}); params tests at other settings; expect asserts response bands for effects, e.g. [{ hz: [20, 200], max_db: -12 }]. Takes a few seconds.`,
    inputSchema: obj({ ...TARGET, ...DRAFT, checks: { type: 'array', items: { type: 'string', enum: CHECK_IDS } }, params: PARAMS, expect: { type: 'array', items: obj({ hz: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }, min_db: { type: 'number' }, max_db: { type: 'number' } }, ['hz']) }, all: { type: 'boolean', description: 'list passing checks in full too' }, attach: ATTACH }),
    readOnly: true,
    // Draft code runs (sandboxed, in quarantine) as with create_module.
    consequential: true,
    async run(store, a) {
      const t = await target(store, a, true);
      const opts = testOptions(a);
      const before = store.bench?.kind === t.kind ? store.bench.before : undefined;
      const r = await runTest(store, t, opts, before);
      const out = { title: r.module.name, role: r.module.role, ...compact(r, a.all === true), module: t.kind };
      const want = Array.isArray(a.attach) ? a.attach : [];
      const media: Media[] = [];
      if (want.includes('response') && r.response) media.push(await png(curvePng([r.response], -48, 24), `${r.module.name}: frequency response, 20 Hz–20 kHz, −48..+24 dB`));
      if (want.includes('spectrum') && r.spectrum) media.push(await png(curvePng([r.spectrum], -120, 0), `${r.module.name}: spectrum (${r.module.role === 'instrument' ? 'C4' : '1 kHz sine in'}), 20 Hz–20 kHz, −120..0 dBFS`));
      return attach(out, media);
    },
  },
  {
    name: 'profile_module',
    description: 'Measure where a module\'s render time goes, in quarantine, with statistics you can trust: each scenario runs once to warm up (thrown away), then reps rounds (default 5) in rotated order; every row gives the median ms per 512-frame block (the studio\'s block; the budget is 1.5 ms per module), p10, p90 and a 95 % interval of the median. Instruments: idle, 1, 2, 4, 8 and 16 notes held around the same pitch, and the tail after release; per_voice is a slope fitted over every run with its interval, reported as per_voice_ms only when the interval excludes zero, and a cost that stops rising (a voice limit) is called out. Effects: silence, noise and the silence after it. Modules that do not report their own render time are timed by round trip less the measured messaging overhead. Params whose extremes change the cost beyond the noise. Differences inside the intervals are noise: do not act on them. Give module, track and chain, or code; reps for more runs.',
    inputSchema: obj({ ...TARGET, ...DRAFT, params: PARAMS, reps: { type: 'integer', minimum: 1, maximum: 20 } }),
    readOnly: true,
    // Draft code runs (sandboxed, in quarantine) as with create_module.
    consequential: true,
    async run(store, a) {
      const t = await target(store, a, true);
      const role = store.studio.helloOfKind(t.src.address)?.role ?? 'instrument';
      await show(store, t, role, { running: 'profiling' });
      try {
        const p = await profileModule(opener(store, t), { ...(a.params !== undefined ? { params: paramsOf(a.params) } : {}), ...(a.reps !== undefined ? { reps: intIn(a.reps, 1, 20, 'reps') } : {}) });
        await show(store, t, p.role, { profile: p });
        return { ...p, title: p.module, module: t.kind };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await show(store, t, role, { error: msg });
        throw new ToolError(`the module failed while profiled: ${msg}`);
      }
    },
  },
  {
    name: 'analyse_module',
    description: 'Look closely at one thing a module does, in quarantine. Instruments: hold notes (default C4) at a velocity for hold_s seconds. Effects: feed input sine (freq), noise, impulse, sweep or silence at level_db. Returns level, DC, stereo, pitch and tuning, harmonics 1–8 and THD, inharmonic energy and the strongest stray component, aliasing (effects, sine), attack and release times (instruments), frequency response, latency and decay (effects, noise/sweep/impulse). attach ["spectrum", "response", "waveform"] for pictures.',
    inputSchema: obj({
      ...TARGET, ...DRAFT, params: PARAMS,
      notes: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 127 }, maxItems: 16 }, velocity: { type: 'number', minimum: 0, maximum: 1 }, hold_s: { type: 'number', minimum: 0.05, maximum: 8 },
      input: { type: 'string', enum: ['sine', 'noise', 'impulse', 'sweep', 'silence'] }, freq: { type: 'number', minimum: 10, maximum: 23000 }, level_db: { type: 'number', minimum: -60, maximum: 0 },
      seconds: { type: 'number', minimum: 0.1, maximum: 10 }, attach: ATTACH,
    }),
    readOnly: true,
    // Draft code runs (sandboxed, in quarantine) as with create_module.
    consequential: true,
    async run(store, a) {
      const t = await target(store, a, true);
      const o: AnalyseOptions = {
        ...(a.notes !== undefined ? { notes: (a.notes as unknown[]).map((n) => intIn(n, 0, 127, 'note')) } : {}),
        ...(a.velocity !== undefined ? { velocity: numIn(a.velocity, 0, 1, 'velocity') } : {}),
        ...(a.hold_s !== undefined ? { hold_s: numIn(a.hold_s, 0.05, 8, 'hold_s') } : {}),
        ...(a.input !== undefined ? { input: oneOf(a.input, ['sine', 'noise', 'impulse', 'sweep', 'silence'] as const, 'input') as Signal } : {}),
        ...(a.freq !== undefined ? { freq: numIn(a.freq, 10, 23000, 'freq') } : {}),
        ...(a.level_db !== undefined ? { level_db: numIn(a.level_db, -60, 0, 'level_db') } : {}),
        ...(a.seconds !== undefined ? { seconds: numIn(a.seconds, 0.1, 10, 'seconds') } : {}),
        ...(a.params !== undefined ? { params: paramsOf(a.params) } : {}),
      };
      const role = store.studio.helloOfKind(t.src.address)?.role ?? 'instrument';
      await show(store, t, role, { running: 'analysing' });
      let an;
      try { an = await analyseModule(opener(store, t), o); } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await show(store, t, role, { error: msg });
        throw new ToolError(`the module failed while analysed: ${msg}`);
      }
      await show(store, t, store.studio.helloOfKind(t.src.address)?.role ?? role, { analysis: an });
      const { curves, ...rest } = an;
      const out = { ...rest, title: rest.module, module: t.kind, ...(rest.response ? { response: { shape: rest.response.shape, points: rest.response.hz.map((hz, i) => [hz, rest.response!.db[i]]).filter((_, i) => i % 3 === 0) } } : {}), envelope_db_per_5ms: undefined };
      const want = Array.isArray(a.attach) ? a.attach : [];
      const media: Media[] = [];
      if (want.includes('spectrum')) media.push(await png(curvePng([curves.spectrum], -120, 0), `${an.module}: spectrum of ${an.scenario}, 20 Hz–20 kHz, −120..0 dBFS`));
      if (want.includes('response') && an.response) media.push(await png(curvePng([an.response], -48, 24), `${an.module}: frequency response, −48..+24 dB`));
      if (want.includes('waveform')) media.push(await png(wavePng(curves.wave.min, curves.wave.max), `${an.module}: waveform of ${an.scenario}, ${curves.wave.seconds} s, ±1.2`));
      return attach(out, media);
    },
  },
  {
    name: 'compare_modules',
    description: 'A/B two modules at matched loudness, in quarantine: two versions of one written module (version_b, or version and version_b), a draft against the installed one (code), or two different modules (module_b, or track_b and chain_b). The same material goes through both (instruments: a chord and a run, or notes; effects: a beat, noise or a sine), B is gain-matched to A by integrated loudness (DC offset taken out), and the result says the level offset taken out, B − A by band, crest and width changes, and a null test (B − A relative to A). preserve: true (or tolerances: loudness_db 1, tone_db 1.5, crest_db 1, width 0.05, envelope_pct 20, cpu_pct 25) turns it into a regression test between revisions: it also measures one note\'s attack and release and the CPU cost of both, and says for each aspect whether B kept A within tolerance. attach ["audio"] for the matched renders, A then B.',
    inputSchema: obj({
      ...TARGET, version: { type: 'integer', minimum: 1, description: 'A is this version of module' },
      module_b: { type: 'string' }, track_b: CHAIN_ARG, chain_b: { type: 'integer', minimum: 0, maximum: 8 }, version_b: { type: 'integer', minimum: 1, description: 'B is this version of module (A\'s module when module_b is left out)' },
      ...DRAFT, params: PARAMS, params_b: PARAMS,
      notes: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 127 }, maxItems: 16 }, input: { type: 'string', enum: ['mix', 'noise', 'sine'] }, seconds: { type: 'number', minimum: 0.5, maximum: 8 },
      attach: { type: 'array', items: { type: 'string', enum: ['audio'] } },
      preserve: { type: 'object', description: 'regression check: tolerances B must keep against A (true for the defaults)', properties: { loudness_db: { type: 'number', minimum: 0 }, tone_db: { type: 'number', minimum: 0 }, crest_db: { type: 'number', minimum: 0 }, width: { type: 'number', minimum: 0 }, envelope_pct: { type: 'number', minimum: 0 }, cpu_pct: { type: 'number', minimum: 0 } }, additionalProperties: false },
    }),
    readOnly: true,
    // Draft code runs (sandboxed, in quarantine) as with create_module.
    consequential: true,
    async run(store, a, signal) {
      const { code, name, format, preserve: _p, ...rest } = a;
      const A = await versioned(store, await target(store, rest, false), a.version);
      let B: Target & { v?: number | null };
      if (code !== undefined) B = await target(store, { code, name, format }, true);
      else if (a.module_b !== undefined || a.track_b !== undefined) B = await versioned(store, await target(store, { module: a.module_b, track: a.track_b, chain: a.chain_b }, false), undefined);
      else if (a.version_b !== undefined) B = await versioned(store, A.base, a.version_b);
      else throw new ToolError('give B: version_b (another version of the same module), module_b, track_b and chain_b, or code (a draft)');
      if (A.t.src.hash === B.src.hash && A.t.src.protocol === B.src.protocol && !a.params_b) throw new ToolError('A and B are the same module at the same params: nothing to compare');
      const label = (x: Target, v: number | null) => `${x.src.title}${v ? ` v${v}` : ''}`;
      const names: [string, string] = [label(A.t, A.v), label(B, B.v ?? null)];
      if (names[0] === names[1]) names[1] += ' (B)';
      const role = store.studio.helloOfKind(A.t.src.address)?.role ?? 'instrument';
      await show(store, A.base, role, { running: 'comparing' });
      let c;
      try {
        c = await compareModules(opener(store, A.t), opener(store, B), names, {
          ...(a.notes !== undefined ? { notes: (a.notes as unknown[]).map((n) => intIn(n, 0, 127, 'note')) } : {}),
          ...(a.input !== undefined ? { input: oneOf(a.input, ['mix', 'noise', 'sine'] as const, 'input') } : {}),
          ...(a.seconds !== undefined ? { seconds: numIn(a.seconds, 0.5, 8, 'seconds') } : {}),
          ...(a.params !== undefined ? { paramsA: paramsOf(a.params) } : {}),
          ...(a.params_b !== undefined ? { paramsB: paramsOf(a.params_b) } : a.params !== undefined ? { paramsB: paramsOf(a.params) } : {}),
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await show(store, A.base, role, { error: msg });
        throw new ToolError(`compare failed: ${msg}`);
      }
      const { audio, ...base } = c;
      let view: typeof base & { regression?: ReturnType<typeof regression> } = base;
      if (a.preserve !== undefined) {
        // Regression: also the envelope of one note (instruments) and the CPU cost, each against a tolerance.
        const tol = a.preserve === true || typeof a.preserve !== 'object' ? {} : Object.fromEntries(Object.entries(a.preserve as Record<string, unknown>).map(([k, v]) => [k, numIn(v, 0, 1000, `preserve.${k}`)]));
        const env = role === 'instrument'
          ? await Promise.all([analyseModule(opener(store, A.t), { notes: [60], hold_s: 0.5 }), analyseModule(opener(store, B), { notes: [60], hold_s: 0.5 })]).then(([x, y]) => (x.envelope && y.envelope ? { a: x.envelope, b: y.envelope } : null)).catch(() => null)
          : null;
        const loadedRow = role === 'instrument' ? '4 notes held' : 'noise in';
        const cpu = await Promise.all([profileModule(opener(store, A.t), { reps: 3 }), profileModule(opener(store, B), { reps: 3 })]).then(([x, y]) => {
          const ra = x.rows.find((r) => r.scenario === loadedRow), rb = y.rows.find((r) => r.scenario === loadedRow);
          return ra && rb ? { a: { ms: ra.ms_per_block, ci95: ra.ci95 }, b: { ms: rb.ms_per_block, ci95: rb.ci95 } } : null;
        }).catch(() => null);
        view = { ...view, regression: regression(c, env, cpu, tol) };
      }
      await show(store, A.base, role, { compare: view });
      const want = Array.isArray(a.attach) ? a.attach : [];
      const media: Media[] = [];
      if (want.includes('audio')) {
        const data = await renderAttachment({ kind: 'stereo', pcm: comparisonAudio(audio), sampleRate: 48000 }, signal);
        media.push({ type: 'audio', mime: 'audio/wav', data, caption: `${names[0]} (A), then ${names[1]} (B) gain-matched, ${c.scenario}` });
      }
      const brief = (x: typeof view.a) => ({ module: x.name, rms_dbfs: x.rms_dbfs, peak_dbfs: x.peak_dbfs, crest_db: x.crest_db, width: x.width });
      return attach({ ...view, a: brief(view.a), b: brief(view.b) }, media);
    },
  },
];
