/**
 * The module workbench: read a written module's source, patch it (a new version that takes the old one's place
 * on every track, params kept), and test, profile and analyse any module, or draft code not installed yet.
 * Tests run in a quarantine frame, never on a track: the module only ever sees the device protocol.
 */
import { moduleHtml, isLocalKind, lineage, loadLocalModule, moduleSource } from '../modules.ts';
import { sha256Hex } from '@wubl/host';
import type { Store } from '../state.svelte.ts';
import { testModule, CHECK_IDS, type CheckId, type Expect, type Report } from '../bench/suite.ts';
import { profileModule } from '../bench/profile.ts';
import { analyseModule, type AnalyseOptions, type Signal } from '../bench/analyse.ts';
import { curvePng, wavePng } from '../bench/plot.ts';
import { lineDiff, type BenchVersion, type BenchView } from '../bench/view.ts';
import type { Opener } from '../bench/driver.ts';
import { toBase64 } from '../analysis/png.ts';
import { BUNDLED_DEVICES } from '../generated/devices.ts';
import { attach, bool, intIn, numIn, obj, oneOf, opt, str, ToolError, type AgentTool, type Media } from './args.ts';
import { CHAIN_ARG, chain0, moduleIn } from './routing.ts';

const TARGET = {
  module: { type: 'string', description: 'a module value from list_modules (written modules are sha256:…)' },
  track: CHAIN_ARG,
  chain: { type: 'integer', minimum: 0, maximum: 2, description: 'with track: 0 the instrument, 1–2 the effects' },
};
const DRAFT = {
  code: { type: 'string', description: 'module JavaScript to try without installing it (as for create_module)' },
  name: { type: 'string', maxLength: 24 },
};
const PARAMS = { type: 'object', additionalProperties: { type: 'number' }, description: 'param values to use instead of the defaults, by id' };
const ATTACH = { type: 'array', items: { type: 'string', enum: ['spectrum', 'response', 'waveform'] }, description: 'pictures to send back (PNG)' };

interface Target {
  /** `draft` for code not installed. */
  readonly kind: string;
  readonly src: { address: string; html: string; title: string; hash: string };
  /** Where it sits, when it was named by track and chain (patch_module can swap just that instance). */
  readonly instanceId?: string;
}

async function target(store: Store, a: Record<string, unknown>, draftOk: boolean): Promise<Target> {
  if (a.code !== undefined) {
    if (!draftOk) throw new ToolError('code is for trying a draft: to change a module, give module (or track and chain) and edits');
    const name = opt(a.name, (v) => str(v, 'name', 24))?.trim() || 'DRAFT';
    const html = moduleHtml(name, str(a.code, 'code', 400_000));
    const hash = await sha256Hex(html);
    return { kind: 'draft', src: { address: `sha256:${hash}`, html, title: name, hash } };
  }
  let kind: string, instanceId: string | undefined;
  if (a.track !== undefined) {
    const ref = moduleIn(store.project, chain0(a.track), intIn(a.chain ?? 0, 0, 2, 'chain'));
    kind = ref.kind; instanceId = ref.id;
  } else kind = str(a.module, 'module (or track and chain)', 2000).trim();
  const src = await store.moduleBytes(kind);
  if (!src) throw new ToolError(`no module "${kind}" here: call list_modules`);
  return { kind, src, instanceId };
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

/** Apply exact, once-only replacements in order. */
function applyEdits(code: string, edits: unknown): string {
  if (!Array.isArray(edits) || !edits.length || edits.length > 64) throw new ToolError('edits must be a list of 1–64 { old_text, new_text }');
  let out = code;
  edits.forEach((e: Record<string, unknown>, i) => {
    const o = typeof e?.old_text === 'string' ? e.old_text : null, n = typeof e?.new_text === 'string' ? e.new_text : null;
    if (!o || n === null) throw new ToolError(`edit ${i + 1}: needs old_text (non-empty) and new_text`);
    const count = out.split(o).length - 1;
    if (count !== 1) throw new ToolError(`edit ${i + 1}: old_text occurs ${count} times in the source${i ? ' (after the edits before it)' : ''}; it must occur exactly once: ${count ? 'include more surrounding text' : 'read it again with get_module_source'}`);
    const at = out.indexOf(o);
    out = out.slice(0, at) + n + out.slice(at + o.length);
  });
  return out;
}

export const WORKBENCH_TOOLS: readonly AgentTool[] = [
  {
    name: 'get_module_source',
    description: 'Read the JavaScript of a module written in this studio (create_module or patch_module), with its version history. Give module (from list_modules) or track and chain. version picks an older one (1 = as first written). from_line/to_line read part of a long source. Bundled modules have no source here; they can still be tested.',
    inputSchema: obj({ ...TARGET, version: { type: 'integer', minimum: 1 }, from_line: { type: 'integer', minimum: 1 }, to_line: { type: 'integer', minimum: 1 } }),
    readOnly: true,
    async run(store, a) {
      const t = await target(store, a, false);
      if (!isLocalKind(t.kind)) {
        const bundled = BUNDLED_DEVICES.some((d) => d.id === t.kind);
        throw new ToolError(`${t.src.title} is ${bundled ? 'a bundled module' : 'loaded from an address'}: its source is not kept here. Test, profile and analyse still work on it; to change it, write your own with create_module.`);
      }
      const v = await versionsOf(t.kind);
      let kind = t.kind;
      if (a.version !== undefined) {
        const n = intIn(a.version, 1, v.number ?? 1, 'version');
        kind = v.list.find((x) => x.version === n)!.module;
      }
      const m = await loadLocalModule(kind);
      const code = m ? moduleSource(m) : null;
      if (!m || code === null) throw new ToolError('this module\'s HTML was not built from plain JavaScript (load_module html): there is no source to read');
      const lines = code.split('\n');
      const from = opt(a.from_line, (x) => intIn(x, 1, lines.length, 'from_line')) ?? 1;
      const to = opt(a.to_line, (x) => intIn(x, from, lines.length, 'to_line')) ?? lines.length;
      return {
        module: kind, title: m.title, version: v.list.find((x) => x.module === kind)?.version ?? null, latest: v.number,
        versions: v.list.map((x) => ({ version: x.version, module: x.module, ...(x.note ? { note: x.note } : {}) })),
        lines: lines.length, ...(from !== 1 || to !== lines.length ? { from_line: from, to_line: to } : {}),
        code: lines.slice(from - 1, to).join('\n'),
      };
    },
  },
  {
    name: 'patch_module',
    description: 'Change a written module: exact text replacements (each old_text must occur once, applied in order) or a whole new code. The result is checked in quarantine like create_module, kept as a new version, and takes the old version\'s place on every track that uses it (only_here: only the instance at track/chain), keeping params, automation and MIDI maps. Then it is tested (test: false to skip) and the result compared with the version before.',
    inputSchema: obj({
      ...TARGET,
      edits: { type: 'array', maxItems: 64, items: obj({ old_text: { type: 'string' }, new_text: { type: 'string' } }, ['old_text', 'new_text']) },
      code: { type: 'string', description: 'the whole new source, instead of edits' },
      name: { type: 'string', maxLength: 24 }, note: { type: 'string', maxLength: 200, description: 'what this change does, kept with the version' },
      only_here: { type: 'boolean' }, test: { type: 'boolean' },
    }),
    consequential: true,
    async run(store, a) {
      const { code: newCode, ...rest } = a;
      const t = await target(store, rest, false);
      if (!isLocalKind(t.kind)) throw new ToolError(`${t.src.title} has no source here (bundled or loaded): only modules written with create_module can be patched`);
      const m = await loadLocalModule(t.kind);
      const code = m ? moduleSource(m) : null;
      if (!m || code === null) throw new ToolError('no source to patch: this module was handed over as HTML');
      if ((a.edits === undefined) === (newCode === undefined)) throw new ToolError('give either edits or code');
      const next = newCode !== undefined ? str(newCode, 'code', 400_000) : applyEdits(code, a.edits);
      if (next === code) throw new ToolError('the edits change nothing');
      const name = opt(a.name, (v) => str(v, 'name', 24).trim()) ?? m.title;
      const note = opt(a.note, (v) => str(v, 'note', 200));
      const before = store.bench?.kind === t.kind ? store.bench.test : undefined;
      const fromVersion = (await versionsOf(t.kind)).number;
      const r = await store.loadBytes(moduleHtml(name, next), { title: name, place: false, source: next, parent: t.kind, ...(note ? { note } : {}) });
      if (!r.ok) return { ok: false, reason: r.reason, verdict: r.compatible ? 'a wubl module, but it failed the check' : 'not a wubl module', fix: 'nothing was changed: fix the edit and patch again' };
      const hello = store.studio.helloOfKind(r.kind);
      const onlyHere = opt(a.only_here, (v) => bool(v, 'only_here')) ?? false;
      if (onlyHere && !t.instanceId) throw new ToolError('only_here needs track and chain');
      const swap = r.kind === t.kind ? { swapped: 0, dropped: [] } : store.swapModule(t.kind, r.kind, hello?.params ?? [], onlyHere ? t.instanceId : undefined);
      const diff = lineDiff(code, next);
      const nt: Target = { kind: r.kind, src: (await store.moduleBytes(r.kind))! };
      const version = (await versionsOf(r.kind)).number;
      const patch = { from: t.kind, fromVersion, ...diff, ...(note ? { note } : {}), swapped: swap.swapped };
      const out = {
        ok: true, module: r.kind, title: r.title, version, from_version: fromVersion, lines: `+${diff.added} −${diff.removed}`,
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
    description: 'Measure where a module\'s render time goes, in quarantine: ms per 512-frame block (the studio\'s block; the budget is 1.5 ms per module) idle, with 1, 4 and 16 notes (instruments) or with silence, noise and the silence after it (effects); the cost per extra voice; params whose extremes change the cost; and what to do about it. Give module, track and chain, or code.',
    inputSchema: obj({ ...TARGET, ...DRAFT, params: PARAMS }),
    readOnly: true,
    // Draft code runs (sandboxed, in quarantine) as with create_module.
    consequential: true,
    async run(store, a) {
      const t = await target(store, a, true);
      const role = store.studio.helloOfKind(t.src.address)?.role ?? 'instrument';
      await show(store, t, role, { running: 'profiling' });
      try {
        const p = await profileModule(opener(store, t), { ...(a.params !== undefined ? { params: paramsOf(a.params) } : {}) });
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
];
