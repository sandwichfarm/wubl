// Track freeze end to end (issue #94), headless (never a visible window). A heavy project (15 tracks over 144 bars,
// two convolution returns, a five-module master chain) plus a custom JS instrument on track 16 with one bar of
// notes, as reported. Covers: the reported case; a render slower than real time (the old engine dropped its blocks
// once the live clock caught up and called it a timeout); 20 freeze/unfreeze cycles; an unresponsive module (bounded,
// with diagnostics); cancellation; frozen = unfrozen; undo/redo; dry run; and the engine staying whole throughout.
//
//   node tests/e2e/freeze.mjs                       (after pnpm build)
//   WUBL_SHOTS=1 node tests/e2e/freeze.mjs          also writes docs/screenshots/freeze-*.png
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.WUBL_SHOTS === '1';
const SHOTS = join(root, 'docs/screenshots');
const PORT = process.env.WUBL_PORT ?? '4332';
const BASE = `http://127.0.0.1:${PORT}`;
const CYCLES = Number(process.env.WUBL_FREEZE_CYCLES ?? 20);
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

// A stand-in for the reporter's FELT SUB (their module is not in this repo): a filtered sine bass.
const sub = (name, burnMs = 0) => `wubl.runDevice({ name: '${name}', role: 'instrument',
  params: [{ id: 'tone', name: 'TONE', min: 40, max: 2000, default: 300, curve: 'exp', unit: 'Hz' }], pages: [{ name: 'MAIN', params: ['tone'] }],
  create({ sampleRate }) {
    const osc = new wubl.Osc(); const env = new wubl.Adsr(sampleRate); const f = new wubl.Svf(sampleRate); let tone = 300, note = -1;
    env.attack = 0.01; env.decay = 0.3; env.sustain = 0.6; env.release = 0.4;
    return {
      noteOn(n) { note = n; env.gate(true); }, noteOff(n) { if (n === note) env.gate(false); },
      param(id, v) { if (id === 'tone') tone = v; }, panic() { env.kill(); },
      render(out, off, frames, ctx) {
        ${burnMs ? `if (ctx.offline) { const until = Date.now() + ${burnMs}; while (Date.now() < until) {} }` : ''}
        f.set(tone, 0.2);
        for (let k = 0; k < frames; k++) { const e = env.next(); const s = note >= 0 ? osc.next(wubl.midiToHz(note), sampleRate, 3) * e : 0; f.process(s); const y = f.lp * 0.3; out[(off + k) * 2] += y; out[(off + k) * 2 + 1] += y; }
      },
    };
  } });`;

try {
  if (shots) mkdirSync(SHOTS, { recursive: true });
  for (let i = 0; i < 300; i++) { try { if ((await fetch(`${BASE}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => { const tools = new Map(); window.__mc = { tools }; document.modelContext = { registerTool(t) { tools.set(t.name, t); return Promise.resolve(); } }; });
  await page.goto(`${BASE}/?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-samples'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); localStorage.setItem('wubl.agentMode', 'autopilot'); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const shot = async (file, clip) => { if (!shots) return; await page.screenshot({ path: join(SHOTS, file), ...(clip ? { clip } : {}) }); console.log(`INFO  wrote docs/screenshots/${file}`); };
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  await page.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
  await page.locator('[data-webmcp-on]').click();
  await page.waitForFunction(() => window.__mc.tools.size > 0);
  const run = async (name, input) => {
    const out = await ev(async ([n, i]) => { try { return await window.__mc.tools.get(`wubl_${n}`).execute(i); } catch (e) { return JSON.stringify({ thrown: String(e?.message ?? e) }); } }, [name, input]);
    try { return JSON.parse(out); } catch { return { raw: String(out) }; }
  };
  const healthy = () => ev(() => window.__wubl.studio.health().filter((h) => h.state !== 'running' && h.state !== 'idle').map((h) => `${h.kind}:${h.state}`));
  const settle = () => page.waitForFunction(() => window.__wubl.studio.health().every((h) => h.state === 'running' || h.state === 'idle'), null, { timeout: 30000 }).then(() => true, () => false);
  // The timeline, with the bottom pane closed and track `t`'s row in view (for the screenshots).
  const timeline = async (t) => {
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, centre: { view: 'timeline' }, bottom: { ...l.bottom, open: false } })));
    await page.locator(`[data-lane="${t - 1}"]`).first().scrollIntoViewIfNeeded().catch(() => {});
    await page.waitForTimeout(400);
  };
  const frozen = (t) => ev((t) => !!window.__wubl.project.tracks[t - 1].frozen, t);

  // ---- The reporter's project, approximately: 15 tracks, 144 bars, 96 BPM, two convolution returns, a master chain.
  await run('set_studio', { bpm: 96 });
  let n = await ev(() => window.__wubl.project.tracks.length);
  const inst = ['prism', 'keys', 'poly', 'acid', 'piano', 'dust', 'prism', 'keys', 'poly', 'acid', 'prism', 'keys', 'poly', 'piano', 'acid'];
  while (n < 15) { await run('track', { action: 'add', at: n + 1 }); n++; }
  for (let t = 1; t <= 15; t++) {
    if (!(await ev((t) => !!window.__wubl.project.tracks[t - 1].instrument, t))) await run('add_module', { track: t, module: inst[t - 1] });
    if (!(await ev((t) => !!window.__wubl.project.tracks[t - 1].slots[0], t))) await run('write_clip', { track: t, slot: 1, bars: 4, notes: Array.from({ length: 16 }, (_, i) => ({ start: i, length: 0.9, pitch: 48 + ((i * 7 + t * 3) % 24) })) });
    for (let bar = 1; bar <= 144; bar += 4) await run('timeline', { action: 'place_clip', track: t, slot: 1, bar, bars: 4 });
  }
  if (((await run('returns', { action: 'list' })).returns?.length ?? 0) < 2) await run('returns', { action: 'add' });
  for (const r of ['A', 'B']) await run('add_module', { track: r, module: 'fx-convolve' });
  for (const m of ['fx-eq', 'fx-saturate', 'fx-comp', 'fx-imager', 'fx-limit']) await run('add_module', { track: 'master', module: m });
  for (let t = 1; t <= 15; t++) await run('set_track', { track: t, sends: { A: { db: -12 }, B: { db: -18 } } });
  await run('track', { action: 'add', at: 16 });
  const cm = await run('create_module', { name: 'FELT SUB', code: sub('FELT SUB'), track: 16 });
  check('a custom JS instrument on track 16', cm.ok === true, JSON.stringify(cm).slice(0, 160));
  await run('write_clip', { track: 16, slot: 1, bars: 1, notes: [{ start: 0, length: 1, pitch: 38 }, { start: 2, length: 1, pitch: 33 }] });
  await run('set_track', { track: 16, volume_db: -18 });
  await run('timeline', { action: 'place_clip', track: 16, slot: 1, bar: 1, bars: 1 });
  check('every module is running before the freeze', await settle(), (await healthy()).join(', '));
  const mountedIds = () => ev(() => [...window.__wubl.studio.devices.keys()].sort());
  const initialIds = await mountedIds();
  const setup = { tracks: await ev(() => window.__wubl.project.tracks.length), modules: initialIds.length };
  check('the project: 16 tracks, returns and master chain loaded', setup.tracks === 16 && setup.modules >= 24, JSON.stringify(setup));
  const pv = await run('render_preview', { range: { bars: [1, 1] }, stems: false });
  check('a preview of bar 1 renders', !!pv.render && !pv.error, JSON.stringify(pv).slice(0, 120));

  // Count renders (a dry run must make none).
  await ev(() => { const st = window.__wubl.studio; const f = st.renderBuffers.bind(st); window.__renders = []; st.renderBuffers = (...a) => { window.__renders.push(a[4]?.isolate ? [...a[4].isolate] : null); return f(...a); }; });

  // ---- Dry run: checked, not rendered.
  const dry = await run('batch_edit', { dry_run: true, operations: [{ tool: 'track', input: { action: 'freeze', track: 16 } }] });
  check('a dry-run freeze renders nothing', dry.results?.[0]?.checked_only === true && (await ev(() => window.__renders.length)) === 0, JSON.stringify(dry).slice(0, 160));

  // ---- The reported case: freeze track 16.
  let t0 = Date.now();
  const fz = await run('track', { action: 'freeze', track: 16 });
  const ms = Date.now() - t0;
  check('the reported case freezes (one-bar custom instrument on track 16 of a 6-minute song)', fz.ok === true && fz.frozen === true, JSON.stringify(fz).slice(0, 300));
  check('only track 16 rendered, not the song', JSON.stringify(fz.rendered_tracks) === '[16]' && JSON.stringify(await ev(() => window.__renders.at(-1))) === '[15]', JSON.stringify(fz.rendered_tracks));
  check('and quickly: one bar plus its tail, not six minutes of the mix', ms < 15000 && fz.frames < 48000 * 16, `${ms} ms, ${fz.frames} frames`);
  check('the rest of the engine stays whole', await settle(), (await healthy()).join(', '));
  await timeline(16);
  await shot('freeze-frozen.png', { x: 0, y: 0, width: 1440, height: 900 });

  // ---- Frozen = unfrozen: the frozen audio against the same track rendered live (full mix render, post-fx tap).
  const eq = await ev(async () => {
    const s = window.__wubl;
    const t = s.project.tracks[15];
    const frozenPcm = s.studio.frozenPcm.get(t.frozen.sample);
    s.unfreeze(15);
    await s.studio.syncDevices();
    for (let k = 0; k < 100 && !s.studio.health().filter((h) => h.track === 15).every((h) => h.state === 'running' || h.state === 'idle'); k++) await new Promise((r) => setTimeout(r, 100));
    const r = await s.studio.renderBuffers({ startTick: 0, endTick: 3840 * 2 }, 0, [{ only: new Set([15]), tap: 'post-fx' }]);
    const live = r.pcm[0];
    const len = Math.min(live.length, frozenPcm.length);
    let max = 0, peak = 0;
    for (let i = 0; i < len; i++) { max = Math.max(max, Math.abs(live[i] - frozenPcm[i])); peak = Math.max(peak, Math.abs(live[i])); }
    return { max, peak, len };
  });
  check('frozen audio equals the unfrozen track (deterministic module)', eq.peak > 0.01 && eq.max < 1e-4, JSON.stringify(eq));

  // ---- Repeated cycles, each freeze straight after the unfreeze (it used to start before the modules were back).
  // Hold one remounted instrument's hello beyond the usual 600 ms mount grace
  // period, but well inside the render's four-second initialisation budget.
  if (CYCLES > 1) await ev(() => {
    const st = window.__wubl.studio;
    const original = st.onDeviceMessage.bind(st);
    window.__slowHello = false;
    st.onDeviceMessage = (session, ref, message) => {
      if (session.info.track === 15 && message?.type === 'hello') {
        st.onDeviceMessage = original;
        window.__slowHello = true;
        setTimeout(() => original(session, ref, message), 1000);
      } else original(session, ref, message);
    };
  });
  let cycleFails = [];
  t0 = Date.now();
  for (let k = 0; k < CYCLES; k++) {
    const f = await run('track', { action: 'freeze', track: 16 });
    if (f.ok !== true) { cycleFails.push(`${k + 1}: ${JSON.stringify(f).slice(0, 200)}`); continue; }
    const u = await run('track', { action: 'unfreeze', track: 16 });
    if (u.ok !== true) cycleFails.push(`${k + 1} unfreeze: ${JSON.stringify(u).slice(0, 120)}`);
  }
  check(`${CYCLES} freeze/unfreeze cycles in a row`, cycleFails.length === 0, `${Date.now() - t0} ms; ${cycleFails.slice(0, 2).join(' | ')}`);
  // Live playback keeps a few jobs in flight; a render's would sit on its own timeline, past the live frontier.
  const leaks = await ev(() => {
    const st = window.__wubl.studio;
    return {
      jobs: [...st.jobs.values()].filter((j) => j.t0 > st.scheduler.frontier).length,
      waiters: st.readyWaiters.size, exporting: st.exporting, watch: st.renderWatch !== null,
    };
  });
  check('no render jobs or device waits left over after the cycles', leaks.jobs === 0 && leaks.waiters === 0 && !leaks.exporting && !leaks.watch, JSON.stringify(leaks));
  // Unfreeze returns while the local instrument is still mounting. Compare both
  // sets after they settle, without adding waits between the cycles themselves.
  check('every module running after the cycles', await settle(), (await healthy()).join(', '));
  if (CYCLES > 1) check('a delayed instrument handshake was exercised', await ev(() => window.__slowHello));
  const restoredIds = await mountedIds();
  check('exactly the original module instances after the cycles', restoredIds.length === initialIds.length && initialIds.every((id, i) => restoredIds[i] === id), `${restoredIds.length} of ${initialIds.length} modules`);

  // ---- Undo and redo.
  await run('track', { action: 'freeze', track: 16 });
  await run('history', { action: 'undo' });
  const afterUndo = await frozen(16);
  await run('history', { action: 'redo' });
  check('undo unfreezes, redo freezes again', afterUndo === false && (await frozen(16)) === true);
  await run('track', { action: 'unfreeze', track: 16 });
  const unfrozen = await ev(() => { const t = window.__wubl.project.tracks[15]; return { inst: t.instrument?.kind, clip: t.slots[0]?.notes.length, lane: window.__wubl.arrangement.lanes[15]?.length, vol: t.volume }; });
  check('unfreeze gives back the instrument, the notes, the region and the fader', /^sha256:/.test(unfrozen.inst) && unfrozen.clip === 2 && unfrozen.lane === 1 && unfrozen.vol === -18, JSON.stringify(unfrozen));
  await settle();

  // ---- Slower than real time: a module that takes 20 ms per 10.7 ms block while rendering, on 12 bars (30 s of
  // audio, about a minute of rendering). The live clock passes the render's head start after ~20 s; the old engine
  // then dropped every block in flight and failed with "no block back for 5 s".
  await run('track', { action: 'add', at: 17 });
  const slow = await run('create_module', { name: 'SLOW SUB', code: sub('SLOW SUB', 20), track: 17 });
  check('a slow custom instrument on track 17', slow.ok === true, JSON.stringify(slow).slice(0, 160));
  await run('write_clip', { track: 17, slot: 1, bars: 4, notes: [{ start: 0, length: 2, pitch: 36 }, { start: 8, length: 2, pitch: 31 }] });
  for (const bar of [1, 5, 9]) await run('timeline', { action: 'place_clip', track: 17, slot: 1, bar, bars: 4 });
  await settle();
  t0 = Date.now();
  const sl = await run('track', { action: 'freeze', track: 17 });
  const slowMs = Date.now() - t0;
  check('a render slower than real time runs to the end instead of timing out', sl.ok === true && slowMs > 30000, `${slowMs} ms for ${(sl.frames / 48000).toFixed(1)} s of audio; ${JSON.stringify(sl).slice(0, 240)}`);
  await run('track', { action: 'unfreeze', track: 17 });
  await settle();

  // ---- Cancellation, from the ✕ on the FREEZING badge.
  await timeline(17);
  const pending = ev(() => window.__wubl.freeze(16));
  await page.locator('[data-freezing] [data-freeze-cancel]').first().waitFor({ timeout: 10000 });
  await page.waitForTimeout(1500);
  await shot('freeze-progress.png', { x: 0, y: 0, width: 1440, height: 900 });
  await page.locator('[data-freezing] [data-freeze-cancel]').first().click();
  const cancelled = await pending;
  check('a cancelled freeze fails as cancelled and leaves the track as it was', cancelled.ok === false && cancelled.diagnostic?.error === 'cancelled' && !(await frozen(17)) && !!(await ev(() => window.__wubl.project.tracks[16].instrument)), JSON.stringify(cancelled).slice(0, 240));
  check('every module running after the cancel', await settle(), (await healthy()).join(', '));

  // ---- A module that stops answering mid-render (its render messages are dropped): bounded, with diagnostics.
  await ev(() => {
    const st = window.__wubl.studio;
    const s = [...st.devices.values()].find((x) => x.info.track === 15 && x.info.slot === 0);
    const send = s.handle.send.bind(s.handle);
    let n = 0;
    window.__unmute = () => { s.handle.send = send; };
    // Each render configures its modules first: from then on, 40 blocks come back and then nothing.
    s.handle.send = (m) => { if (m?.type === 'configure') n = 0; if (m?.type === 'render' && m.offline && ++n > 40) return; send(m); };
  });
  t0 = Date.now();
  const hung = await run('track', { action: 'freeze', track: 16 });
  const hungMs = Date.now() - t0;
  await ev(() => window.__unmute());
  const d = hung;
  check('an unresponsive module fails the freeze within the stall time of each attempt', hung.ok === false && hungMs < 2 * 5000 + 10000, `${hungMs} ms`);
  check('the failure names the error, the stage and the module', d.error === 'render_timeout' && d.stage && d.module?.name === 'FELT SUB' && d.module?.where === 'track 16' && d.module?.instance === 'live', JSON.stringify({ error: d.error, stage: d.stage, module: d.module }));
  check('and says how far it got, and when the module last answered', d.progress && d.progress.total_frames > 0 && d.progress.rendered_frames > 0 && d.progress.rendered_frames < d.progress.total_frames && d.progress.last_completed_block >= 0 && d.progress.outstanding_blocks > 0 && d.progress.last_response_ms_ago >= 5000 && d.timeout_ms === 5000 && d.retryable === true && d.attempts === 2 && typeof d.render_id === 'string', JSON.stringify(d.progress));
  check('and that the live engine is whole and nothing changed', d.recovery?.live_engine_healthy === true && d.recovery?.project_restored === true && !(await frozen(16)), JSON.stringify(d.recovery));
  await shot('freeze-failed.png', { x: 0, y: 820, width: 1440, height: 80 });
  check('every module still running after the failure', await settle(), (await healthy()).join(', '));
  const pv2 = await run('render_preview', { range: { bars: [1, 1] }, stems: false, fresh: true });
  check('a preview after the failed freeze renders', !!pv2.render && !pv2.error, JSON.stringify(pv2).slice(0, 120));
  const again = await run('track', { action: 'freeze', track: 16 });
  check('and the next freeze succeeds', again.ok === true, JSON.stringify(again).slice(0, 200));

  // ---- Freezing while playing: playback stops for the render (documented), and nothing else changes.
  await run('track', { action: 'unfreeze', track: 16 });
  await settle();
  await ev(() => window.__wubl.togglePlay());
  await page.waitForTimeout(500);
  const fp = await run('track', { action: 'freeze', track: 16 });
  check('freeze while playing renders (playback stops for it)', fp.ok === true && (await ev(() => window.__wubl.studio.scheduler.playing)) === false, JSON.stringify(fp).slice(0, 160));

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
process.exit(failures ? 1 : 0);
