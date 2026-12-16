// Sound commissioning end to end in the built studio (issue #69 §18), headless (never a visible window): a disposable
// project at 112 BPM in D# minor (felt keys, pad, sub, a prism pluck, soft kit) on the timeline; then the agent's
// `sound` tool, exactly as an agent drives it: providers, estimate, commission four pitched porcelain-and-wood
// one-shots (working meanwhile), wait, measure and validate them, reject the worst, audition alone and in the song
// (the project is put back), refine one, adopt, layer it with the pluck on a new track, render and measure, undo and
// redo, save, reload, reopen and find the layer, the sample and its provenance. A remote provider with a fake key
// shows that an agent's paid request waits for the musician (never approved here) and that no key reaches a result.
// Screenshots (WUBL_SHOTS=1) go to docs/sound/; a compact transcript to docs/sound/demo.json. Tools run through a
// stub WebMCP, as tests/e2e/samples.mjs.
//
//   node tests/e2e/sound.mjs      (expects apps/studio/dist to be built; WUBL_PORT overrides 4391)
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4391';
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = join(root, 'docs/sound');
const SHOTS = process.env.WUBL_SHOTS === '1';
const FAKE_KEY = 'sk-FAKE-e2e-key-not-real';
const t0 = Date.now();
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0, checks = 0;
const check = (name, ok, detail = '') => { checks++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const transcript = [];
const raws = [];
/** Shorten a result for the transcript: long strings cut, long arrays cut. */
const trim = (v, d = 0) => {
  if (typeof v === 'string') return v.length > 240 ? `${v.slice(0, 240)}…` : v;
  if (Array.isArray(v)) return (d > 4 ? v.slice(0, 2) : v.slice(0, 8)).map((x) => trim(x, d + 1)).concat(v.length > 8 ? [`… ${v.length - 8} more`] : []);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x, d + 1)]));
  return v;
};

// D# minor: i (D#m) – VI (B) – III (F#) – VII (C#), one chord a bar, 4 bars of 4 beats.
const CHORDS = [[63, 66, 70], [59, 63, 66], [61, 66, 70], [61, 65, 68]];
const ROOTS = [39, 35, 42, 37];
const keysNotes = CHORDS.flatMap((c, b) => c.map((p, i) => ({ start: b * 4 + i * 0.04, length: 3.5, pitch: p, velocity: 0.55 })));
const padNotes = CHORDS.flatMap((c, b) => c.map((p) => ({ start: b * 4, length: 4, pitch: p - 12, velocity: 0.45 })));
const subNotes = ROOTS.flatMap((p, b) => [{ start: b * 4, length: 2.5, pitch: p, velocity: 0.8 }, { start: b * 4 + 3, length: 0.75, pitch: p, velocity: 0.6 }]);
const pluckNotes = CHORDS.flatMap((c, b) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ start: b * 4 + i * 0.5, length: 0.3, pitch: [c[0] + 12, c[1] + 12, c[2] + 12, c[1] + 12][i % 4], velocity: i % 2 ? 0.5 : 0.7 })));
const kitNotes = [0, 1, 2, 3].flatMap((b) => [{ start: b * 4, length: 0.25, pitch: 36, velocity: 0.7 }, { start: b * 4 + 2.5, length: 0.25, pitch: 36, velocity: 0.5 }, { start: b * 4 + 1, length: 0.25, pitch: 41, velocity: 0.5 }, { start: b * 4 + 3, length: 0.25, pitch: 41, velocity: 0.55 }, ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ start: b * 4 + i * 0.5, length: 0.1, pitch: 38, velocity: 0.25 }))]);

const DESCRIPTION = 'A softly struck porcelain-and-wood percussion instrument with an intimate, warm character, a short natural decay and minimal low-frequency energy. It should complement the felt piano and be suitable for layering with a synthesised pluck.';

try {
  mkdirSync(OUT, { recursive: true });
  for (let i = 0; i < 300; i++) { try { if ((await fetch(`${BASE}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => { const tools = new Map(); window.__mc = { tools }; document.modelContext = { registerTool(t) { tools.set(t.name, t); return Promise.resolve(); } }; });

  // A fresh browser context with its own storage cleared: nobody's real project is touched.
  await page.goto(`${BASE}/?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-samples'); indexedDB.deleteDatabase('wubl-modules'); indexedDB.deleteDatabase('wubl-sound'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const right = (view) => ev((view) => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view } })), view);
  const shot = async (file, full = false) => { await page.waitForTimeout(500); await page.screenshot({ path: join(OUT, file), ...(full ? {} : { clip: { x: 760, y: 0, width: 680, height: 900 } }) }); console.log(`INFO  wrote docs/sound/${file}`); };
  /** A screenshot step never aborts the rest: it becomes a FAIL line. */
  const shotStep = async (name, f) => { if (!SHOTS) return; try { await f(); check(`screenshot ${name}`, true); } catch (e) { check(`screenshot ${name}`, false, String(e?.message ?? e).split('\n')[0].slice(0, 200)); } };
  const webmcp = async () => {
    await right('agent');
    if (!(await ev(() => window.__mc.tools.size > 0))) {
      await page.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
      await page.locator('[data-webmcp-on]').click();
    }
    await page.waitForFunction(() => window.__mc.tools.size > 0);
  };
  await webmcp();
  // The musician lets the agent act directly (AUTOPILOT), so each change lands without a proposal to accept.
  await ev(() => window.__wubl.setAgentMode('autopilot'));
  const run = async (name, input, step = null) => {
    const tool = await ev((n) => window.__mc.tools.has(`wubl_${n}`), name);
    if (!tool) throw new Error(`no WebMCP tool wubl_${name}`);
    const out = await ev(async ([n, i]) => { try { const r = await window.__mc.tools.get(`wubl_${n}`).execute(i); return typeof r === 'string' ? r : JSON.stringify(r); } catch (e) { return JSON.stringify({ thrown: String(e?.message ?? e) }); } }, [name, input]);
    raws.push(String(out));
    let res; try { res = JSON.parse(out); } catch { res = { raw: String(out) }; }
    if (step) transcript.push({ step, tool: name, input, result: trim(res) });
    return res;
  };
  const projectJson = () => ev(() => JSON.stringify(window.__wubl.project));
  const trackNames = () => ev(() => window.__wubl.project.tracks.map((t) => t?.name ?? null));
  const streaming = () => page.waitForFunction(() => window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 });

  // ---------------------------------------------------------------- the disposable project (§18)
  const mods = (await run('list_modules', {})).modules ?? [];
  const has = (m) => mods.some((x) => x.module === m);
  const PRISM = has('prism') ? 'prism' : mods.find((x) => /prism/.test(x.module))?.module;
  check('bundled modules: keys and prism are there', has('keys') && !!PRISM, `${mods.length} modules, prism = ${PRISM}`);
  const KIT = 1, SUB = 2, PIANO = 3, PAD = 4, PLUCK = 5;
  const setup = [
    await run('transport', { action: 'tempo', bpm: 112 }),
    await run('add_module', { track: PIANO, module: 'keys' }),
    await run('add_module', { track: PLUCK, module: PRISM }),
    await run('track', { action: 'rename', track: KIT, name: 'WOOD KIT' }),
    await run('track', { action: 'rename', track: PIANO, name: 'FELT PIANO' }),
    await run('track', { action: 'rename', track: PLUCK, name: 'PLUCK' }),
    await run('track', { action: 'rename', track: SUB, name: 'SUB' }),
    await run('track', { action: 'rename', track: PAD, name: 'PAD' }),
    await run('set_track', { track: PLUCK, volume_db: -10 }),
  ];
  for (const [t, notes] of [[KIT, kitNotes], [SUB, subNotes], [PIANO, keysNotes], [PAD, padNotes], [PLUCK, pluckNotes]]) {
    setup.push(await run('write_clip', { track: t, slot: 7, bars: 4, notes }));
    setup.push(await run('timeline', { action: 'place_clip', track: t, slot: 7, bar: 1, bars: 4 }));
  }
  setup.push(await run('brief', { action: 'set', fields: { title: 'porcelain night (e2e)', genre: 'dark atmospheric electronic', key: 'D# minor', bpm: 112, mood: 'dark, intimate, warm' } }));
  for (const [t, role] of [[KIT, 'drums'], [SUB, 'bass'], [PIANO, 'keys'], [PAD, 'pad'], [PLUCK, 'pluck']]) setup.push(await run('brief', { action: 'role', track: t, role }));
  await streaming();
  const badSetup = setup.filter((r) => r.thrown || r.error);
  const brief = await run('brief', { action: 'get' });
  check('project: 112 BPM, D# minor brief, 5 tracks on bars 1–4', badSetup.length === 0 && (await ev(() => window.__wubl.project.bpm)) === 112 && /D#|D♯/.test(JSON.stringify(brief.brief ?? brief).slice(0, 2000)),
    badSetup.length ? JSON.stringify(badSetup).slice(0, 300) : `tracks ${JSON.stringify((await trackNames()).slice(0, 6))}`);
  transcript.push({ step: '0 project', tracks: (await trackNames()).slice(0, 6), bpm: 112, key: 'D# minor', pluck_module: PRISM });

  // ---------------------------------------------------------------- 1. providers
  const prov = await run('sound', { action: 'providers' }, '1 providers');
  const proc = prov.providers?.find((p) => p.id === 'wubl-procedural');
  check('1 providers: wubl-procedural is enabled, ready, local, free, pitch native', proc?.enabled && proc?.ready && proc?.execution === 'local' && proc?.cost === 'free' && proc?.features?.pitch === 'native', JSON.stringify(prov.providers?.map((p) => [p.id, p.enabled, p.ready])));

  // ---------------------------------------------------------------- 2. estimate (nothing sent)
  const BRIEF = {
    type: 'pitched-one-shot', name: 'porcelain wood', description: DESCRIPTION, character: ['porcelain', 'wood', 'warm', 'intimate'],
    candidates: 4, root_note: 'D#4', decay_ms: [150, 600], isolated: true, dry: true, natural_decay: true,
    context: { include_key: true, include_tempo: true, complement_tracks: [PIANO], avoid_masking_tracks: [SUB] },
  };
  const jobsBefore = await ev(() => window.__wubl.sound.jobs.all?.().length ?? window.__wubl.sound.listFor(true).length);
  const est = await run('sound', { action: 'estimate', ...BRIEF }, '2 estimate');
  const jobsAfter = await ev(() => window.__wubl.sound.jobs.all?.().length ?? window.__wubl.sound.listFor(true).length);
  check('2 estimate: free, feasibility listed, nothing sent (no job made)', !est.thrown && est.provider === 'wubl-procedural' && Array.isArray(est.feasibility) && est.sounds === 4 && jobsAfter === jobsBefore,
    `${est.thrown ?? ''} cost ${JSON.stringify(est.estimate)} · ${est.feasibility?.length} feasibility items · jobs ${jobsBefore}→${jobsAfter}`);

  // ---------------------------------------------------------------- 3–4. commission, keep working
  const tc = Date.now();
  const com = await run('sound', { action: 'commission', provider: 'auto', ...BRIEF }, '3 commission');
  const tReturn = Date.now() - tc;
  const JOB = com.job;
  check('3 commission: a job id at once', com.ok && typeof JOB === 'string' && ['queued', 'generating', 'analysing', 'downloading'].includes(com.status), `${JOB} ${com.status} in ${tReturn} ms · ${com.thrown ?? ''}`);
  if (!JOB) throw new Error(`commission failed: ${JSON.stringify(com).slice(0, 300)}`);
  const sess = await run('get_session', {});
  const midStatus = await ev((j) => window.__wubl.sound.jobs.get(j)?.status, JOB);
  check('4 working while it runs: get_session answered, the job had not finished when commission returned', !!sess.tracks && !['ready', 'partially_completed'].includes(com.status), `commission returned ${com.status}; after get_session the job is ${midStatus}`);
  transcript.push({ step: '4 meanwhile', tool: 'get_session', commission_returned_status: com.status, commission_returned_ms: tReturn, job_status_after_get_session: midStatus });

  // ---------------------------------------------------------------- 5. wait
  let st = await run('sound', { action: 'status', job: JOB, wait_seconds: 60 }, '5 status');
  for (let i = 0; i < 4 && !['ready', 'partially_completed', 'failed'].includes(st.status); i++) st = await run('sound', { action: 'status', job: JOB, wait_seconds: 60 }, '5 status');
  const cands = (st.candidates ?? []).filter((c) => c.status !== 'failed');
  check('5 status: ready with 4 candidates (or partial, reported as such)', (st.status === 'ready' && cands.length === 4) || (st.status === 'partially_completed' && st.completed_candidates === cands.length), `${st.status} · ${st.completed_candidates}/${st.requested_candidates} · ${(Date.now() - tc) / 1000}s`);

  // ---------------------------------------------------------------- 6. measure + validate each
  const measured = [];
  for (const c of cands) {
    const an = await run('sound', { action: 'analyse', candidate: c.id }, '6 analyse');
    const va = await run('sound', { action: 'validate', candidate: c.id }, '6 validate');
    measured.push({ id: c.id, tuning_error_cents: an.headline?.tuning_error_cents ?? null, detected_note: an.headline?.detected_note, decay_ms: an.headline?.decay_ms, attack_ms: an.headline?.attack_ms, peak_dbfs: an.headline?.peak_dbfs, issues: va.issues ?? [], thrown: an.thrown ?? va.thrown });
  }
  console.log(`INFO  candidates: ${JSON.stringify(measured)}`);
  check('6 analyse + validate: every candidate measured (note, tuning error, decay)', measured.length === cands.length && measured.every((m) => !m.thrown && typeof m.tuning_error_cents === 'number' && m.detected_note), JSON.stringify(measured.map((m) => [m.id, m.detected_note, m.tuning_error_cents, m.decay_ms, m.issues.length])));
  transcript.push({ step: '6 measurements', candidates: measured });

  // ---------------------------------------------------------------- 7. reject the unsuitable one
  const withIssues = measured.filter((m) => m.issues.length);
  const worst = withIssues.length ? withIssues.sort((a, b) => b.issues.length - a.issues.length)[0] : [...measured].sort((a, b) => Math.abs(b.tuning_error_cents ?? 0) - Math.abs(a.tuning_error_cents ?? 0))[0];
  const why = withIssues.length ? `validation issues: ${JSON.stringify(worst.issues).slice(0, 200)}` : `all passed validation; largest tuning error ${worst.tuning_error_cents} cents`;
  const rej = await run('sound', { action: 'reject', candidates_ids: [worst.id] }, '7 reject');
  const rejSt = await ev((id) => window.__wubl.sound.jobs.candidate(id)?.cand.status, worst.id);
  check('7 reject the unsuitable candidate', rej.ok && rejSt === 'rejected', `${worst.id}: ${why}`);
  transcript.push({ step: '7 why', rejected: worst.id, why });
  const keep = measured.filter((m) => m.id !== worst.id);

  // ---------------------------------------------------------------- 8. audition alone and in the song
  const pv = await run('sound', { action: 'preview', candidate: keep[0].id, notes: ['D#4'], attach: ['audio'] }, '8 preview');
  const pvAudio = Array.isArray(pv.content) || /audio\/wav/.test(JSON.stringify(pv).slice(0, 4000));
  check('8 preview: played at D#4 with its measurements', !pv.thrown && (pv.played ?? '').includes('D#4') && typeof pv.tuning_error_cents === 'number', `${pv.thrown ?? ''} ${pv.played} · ${pv.seconds}s · audio in this WebMCP result: ${pvAudio} (WebMCP returns JSON only, so attach: ["audio"] reaches only chat agents)`);
  const ci = await run('sound', { action: 'compare', candidates_ids: keep.map((k) => k.id) }, '8 compare isolated');
  check('8 compare isolated (loudness matched)', !ci.thrown && JSON.stringify(ci).length > 50, JSON.stringify(ci).slice(0, 220));
  const before = await projectJson();
  const cc = await run('sound', { action: 'compare', candidates_ids: keep.map((k) => k.id), range: { bars: [1, 4] }, track: PLUCK, mode: 'layer' }, '8 compare in context');
  const after = await projectJson();
  check('8 compare in context: each candidate layered on the pluck, project_restored true', !cc.thrown && cc.project_restored === true && cc.results?.length === keep.length, `${cc.thrown ?? ''} ${JSON.stringify(cc.results?.map((r) => [r.candidate, r.relative_level_db, r.mix_lufs_delta, r.masking?.length]))}`);
  check('8 the project JSON is byte-identical before and after the in-context compare', before === after, `${before.length} vs ${after.length} chars`);

  // ---------------------------------------------------------------- 9. refine
  const best = [...keep].sort((a, b) => Math.abs(a.tuning_error_cents ?? 99) - Math.abs(b.tuning_error_cents ?? 99))[0];
  const rf = await run('sound', { action: 'refine', candidate: best.id, instruction: 'a little shorter and a touch brighter, same porcelain-and-wood body', preserve: ['timbre', 'pitch'], changes: { decay_ms: [120, 350], character: ['porcelain', 'wood', 'warm', 'intimate', 'bright'] }, candidates: 2 }, '9 refine');
  check('9 refine: a linked job with its method and whether the timbre is kept', rf.ok && rf.refines === best.id && !!rf.method && !!rf.preserves_timbre, `${rf.thrown ?? ''} job ${rf.job} method ${rf.method} · preserves_timbre: ${rf.preserves_timbre}`);
  let rst = await run('sound', { action: 'status', job: rf.job, wait_seconds: 60 }, '9 refine status');
  for (let i = 0; i < 3 && !['ready', 'partially_completed', 'failed'].includes(rst.status); i++) rst = await run('sound', { action: 'status', job: rf.job, wait_seconds: 60 });
  const refined = (rst.candidates ?? []).filter((c) => c.status !== 'failed');
  check('9 refinement ready, candidates linked to their parent', ['ready', 'partially_completed'].includes(rst.status) && refined.length > 0 && refined.every((c) => c.parent === best.id), `${rst.status} · ${JSON.stringify(refined.map((c) => [c.id, c.parent, c.method, c.tuning_error_cents, c.decay_ms]))}`);
  const lst = await run('sound', { action: 'list' }, '9 list (lineage)');
  check('9 list shows the lineage', JSON.stringify(lst).includes(best.id) && lst.commissions?.some((c) => c.refines === best.id), JSON.stringify(lst.lineage ?? lst).slice(0, 200));
  const chosen = refined[0] ?? { id: best.id };

  await shotStep('commissions.png', async () => {
    await right('samples');
    await page.locator('[data-sound-tab="commissions"]').click({ timeout: 5000 });
    await page.locator('[data-sound-commissions] [data-sound-cand]').first().waitFor({ timeout: 5000 });
    await page.locator(`[data-sound-cand="${chosen.id}"]`).first().scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    await shot('commissions.png');
  });
  // ---------------------------------------------------------------- 10. adopt
  const ad = await run('sound', { action: 'adopt', candidates_ids: [chosen.id], name: 'porcelain wood D#4' }, '10 adopt');
  const SAMPLE = ad.adopted?.[0]?.sample;
  check('10 adopt into the library', ad.ok && typeof SAMPLE === 'string', `${ad.thrown ?? ''} ${chosen.id} → ${SAMPLE} (${ad.adopted?.[0]?.name})`);

  // ---------------------------------------------------------------- 11–12. map as a layer with the pluck
  const pluckBefore = await ev((t) => JSON.stringify(window.__wubl.project.tracks[t - 1]), PLUCK);
  const tracksBefore = await ev(() => window.__wubl.project.tracks.filter(Boolean).length);
  const namesBefore = await trackNames();
  const mp = await run('sound', { action: 'map', candidates_ids: [chosen.id], layer_with: PLUCK, layout: 'pitched' }, '11-12 map layer_with pluck');
  await streaming().catch(() => {});
  const pluckAfter = await ev((t) => JSON.stringify(window.__wubl.project.tracks[t - 1]), PLUCK);
  const LAYER = mp.track;
  const layerTrack = await ev((t) => { const x = window.__wubl.project.tracks[t - 1]; return x ? { name: x.name, zones: x.instrument?.keymap?.zones.length ?? 0, sample: x.instrument?.keymap?.zones[0]?.sample ?? null } : null; }, LAYER);
  check('11 mapped into a playable sampler (keymap zone with the adopted sample)', mp.ok && layerTrack?.zones >= 1 && layerTrack.sample === SAMPLE, `${mp.thrown ?? ''} track ${LAYER} ${JSON.stringify(layerTrack)} layout ${mp.layout}`);
  check('12 layered with the pluck on a new track; the pluck track is unchanged', mp.layered_with === PLUCK && pluckBefore === pluckAfter && LAYER !== PLUCK && !namesBefore[LAYER - 1] !== undefined && (await ev(() => window.__wubl.project.tracks.filter(Boolean).length)) >= tracksBefore, `pluck unchanged: ${pluckBefore === pluckAfter} · new track ${LAYER} "${layerTrack?.name}" (was "${namesBefore[LAYER - 1]}")`);

  // ---------------------------------------------------------------- 13. measure in the song
  const rp = await run('render_preview', { range: { bars: [1, 4] } }, '13 render_preview');
  const layerStem = (rp.tracks ?? []).find((t) => t.track === LAYER || t.name === layerTrack?.name);
  check('13 render_preview: the song with the layer measured', typeof rp.master?.lufs === 'number' && rp.master.lufs > -60, `master ${rp.master?.lufs} LUFS · TP ${rp.master?.true_peak_dbtp} · layer stem ${JSON.stringify(layerStem ?? null).slice(0, 160)} ${rp.thrown ?? ''}`);
  transcript.push({ step: '13 measured', master: rp.master, layer: layerStem ?? null, masking: trim(rp.masking ?? null) });

  // ---------------------------------------------------------------- 14. revert, then retain
  const hl = await run('history', { action: 'list' });
  const und = await run('history', { action: 'undo' }, '14 undo');
  const goneAfterUndo = await ev(([t, n]) => window.__wubl.project.tracks[t - 1]?.name !== n, [LAYER, layerTrack?.name]);
  const pluckAfterUndo = await ev((t) => JSON.stringify(window.__wubl.project.tracks[t - 1]), PLUCK);
  check('14 undo removes the layer track, the pluck is untouched', !und.thrown && goneAfterUndo && pluckAfterUndo === pluckBefore, `${JSON.stringify(und).slice(0, 120)} · last steps ${JSON.stringify((hl.steps ?? hl.history ?? []).slice(-3)).slice(0, 200)}`);
  const red = await run('history', { action: 'redo' }, '14 redo');
  const backAfterRedo = await ev(([t, n]) => window.__wubl.project.tracks[t - 1]?.name === n, [LAYER, layerTrack?.name]);
  check('14 redo brings the layer back (retained)', !red.thrown && backAfterRedo, JSON.stringify(red).slice(0, 120));

  // ---------------------------------------------------------------- 15. save, reload, reopen, recover
  const sv = await run('projects', { action: 'save_version', label: 'porcelain layer on the pluck' }, '15 save_version');
  const PID = sv.id ?? sv.project?.id ?? (await ev(() => window.__wubl.projectId ?? null));
  check('15 saved as a project version', !sv.thrown && (sv.ok !== false), JSON.stringify(sv).slice(0, 200));
  const infoBefore = await run('sample', { action: 'info', sample: SAMPLE });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => !!window.__wubl?.project, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await webmcp();
  let reopened = await ev(([t, n]) => window.__wubl.project.tracks[t - 1]?.name === n, [LAYER, layerTrack?.name]);
  let how = 'restored on load';
  if (!reopened) {
    const pl = await run('projects', { action: 'list' }, '15 projects list');
    const id = PID ?? pl.projects?.[0]?.id;
    await run('projects', { action: 'open', id }, '15 projects open');
    reopened = await ev(([t, n]) => window.__wubl.project.tracks[t - 1]?.name === n, [LAYER, layerTrack?.name]);
    how = `opened ${id}`;
  }
  check('15 after a reload the project has the layer track', reopened, `${how}; tracks ${JSON.stringify((await trackNames()).slice(0, 8))}`);
  const zoneSample = await ev((t) => window.__wubl.project.tracks[t - 1]?.instrument?.keymap?.zones[0]?.sample ?? null, LAYER);
  const info = await run('sample', { action: 'info', sample: SAMPLE }, '15 sample info');
  const gen = info.generated ?? info.info?.generated ?? info.sample?.generated;
  check('15 the adopted sample is in the library with provenance (provider, commission, seed, licence)', !info.thrown && zoneSample === SAMPLE && gen?.provider === 'wubl-procedural' && !!gen?.commission_id && gen?.seed !== undefined && !!(gen?.license ?? gen?.licence),
    `${info.thrown ?? ''} zone ${zoneSample === SAMPLE} · ${JSON.stringify(gen ?? info).slice(0, 260)}`);
  const stored = await ev((id) => window.__wubl.sound.sampleInfo(id)?.generated ?? null, SAMPLE);
  check('15 provenance is stored with the sample (store level)', stored?.provider === 'wubl-procedural' && stored?.commission_id === rf.job && stored?.candidate_id === chosen.id && stored?.parent_candidate === best.id && stored?.seed !== null && stored?.license === 'own', JSON.stringify(stored && { provider: stored.provider, commission_id: stored.commission_id, candidate_id: stored.candidate_id, parent: stored.parent_candidate, seed: stored.seed, license: stored.license, commercial_use: stored.commercial_use }));
  transcript.push({ step: '15 stored provenance', generated: trim(stored) });
  check('15 provenance survives the reload unchanged', JSON.stringify(infoBefore.generated ?? infoBefore) === JSON.stringify(info.generated ?? info), '');
  const lst2 = await run('sound', { action: 'list' }, '15 list after reload');
  check('15 the commissions and their lineage survive the reload', lst2.commissions?.some((c) => c.job === JOB) && lst2.commissions?.some((c) => c.refines === best.id), JSON.stringify(lst2.commissions?.map((c) => [c.job, c.status, c.refines ?? null])).slice(0, 220));
  await streaming().catch(() => {});

  // ---------------------------------------------------------------- the musician's approval for a paid provider
  await ev(async (k) => { const s = window.__wubl.sound; await s.saveProvider({ id: 'elevenlabs', kind: 'elevenlabs', name: 'ElevenLabs', base: '', model: '' }, k); s.setSettings({ allow_remote: true, enabled: { ...s.settings.enabled, elevenlabs: true } }); }, FAKE_KEY);
  const prov2 = await run('sound', { action: 'providers' }, 'approval providers');
  const el = await run('sound', { action: 'commission', provider: 'elevenlabs', ...BRIEF, candidates: 1, name: 'porcelain (remote)' }, 'approval commission elevenlabs');
  check('approval: an agent\'s request to a paid provider waits for the musician', el.status === 'awaiting_approval' && /musician/.test(el.waiting_for ?? ''), `${el.thrown ?? ''} ${el.job} ${el.status} · ${el.waiting_for}`);
  await shotStep('approval.png', async () => {
    await right('samples');
    await page.locator('[data-sound-tab="commissions"]').click({ timeout: 5000 });
    await page.locator('[data-sound-approval]').first().waitFor({ timeout: 5000 });
    await page.locator('[data-sound-approval]').first().scrollIntoViewIfNeeded();
    await shot('approval.png');
  });
  const can = el.job ? await run('sound', { action: 'cancel', job: el.job }, 'approval cancel') : { thrown: 'no job' };
  check('approval: cancelled by the tool, never approved, nothing sent', can.ok && can.status === 'cancelled' && !(await ev((j) => window.__wubl.sound.jobs.get(j)?.committed ?? false, el.job)), JSON.stringify(can).slice(0, 160));
  await ev(() => { const s = window.__wubl.sound; s.setSettings({ allow_remote: false, enabled: { ...s.settings.enabled, elevenlabs: false } }); });
  const leaked = raws.filter((r) => r.includes(FAKE_KEY) || r.includes('FAKE-e2e'));
  check('no credential appears in any tool result', leaked.length === 0 && raws.length > 30, `${raws.length} results scanned, ${leaked.length} with the key; providers: ${JSON.stringify(prov2.providers?.map((p) => [p.id, p.ready, p.why ?? '']))}`);

  // ---------------------------------------------------------------- screenshots
  await shotStep('generate.png', async () => {
    await right('samples');
    await page.locator('[data-sound-tab="generate"]').click({ timeout: 5000 });
    await page.locator('[data-sound-desc]').first().fill(DESCRIPTION, { timeout: 5000 });
    await page.waitForTimeout(800);
    await ev(() => document.querySelector('[data-sound-generate]')?.scrollIntoView({ block: 'start' }));
    await shot('generate.png');
  });
  await shotStep('providers.png', async () => {
    await right('samples');
    await page.locator('[data-sound-tab="generate"]').click({ timeout: 5000 });
    await page.locator('[data-sound-providers]').waitFor({ timeout: 5000 });
    await ev(() => document.querySelector('[data-sound-providers]')?.scrollIntoView({ block: 'start' }));
    await shot('providers.png');
  });
  await shotStep('layer.png', async () => {
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, centre: { view: 'mix' }, right: { ...l.right, open: false } })));
    await page.waitForTimeout(600);
    const txt = await page.evaluate(() => document.body.innerText);
    const nm = String(layerTrack?.name ?? '').slice(0, 6); if (!nm || !txt.includes(nm)) throw new Error(`the mixer does not show "${layerTrack?.name}"`);
    await shot('layer.png', true);
  });

  const stopped = await ev(() => window.__wubl.devices.filter((d) => d.status === 'stopped').map((d) => `${d.kind}: ${d.error}`));
  check('no module stopped', stopped.length === 0, stopped.join(' | '));
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
  writeFileSync(join(OUT, 'demo.json'), `${JSON.stringify({ issue: 69, scenario: '§18', at: new Date().toISOString(), checks, failures, steps: transcript }, null, 1)}\n`);
}
console.log(`sound e2e: ${checks} checks, ${failures} failed, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
