// Engine stability end to end (issue #75), headless (never a visible window): a bus that answers at once no longer
// breaks the mix, a freeze that loses a module mid-render fails explicitly and leaves every module running, a dry
// run never renders, and sample metadata states its scales and confidence.
//
//   node tests/e2e/stability.mjs                       (after pnpm build)
//   WUBL_SHOTS=1 node tests/e2e/stability.mjs          also writes docs/screenshots/stability-*.png
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.WUBL_SHOTS === '1';
const SHOTS = join(root, 'docs/screenshots');
const PORT = process.env.WUBL_PORT ?? '4331';
const BASE = `http://127.0.0.1:${PORT}`;
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

// A 2-bar drum loop at 120 BPM (48 kHz mono, 16-bit WAV), for the sample metadata.
const SR = 48000;
function wavOf(x) {
  const n = x.length, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32000), 44 + i * 2);
  return b.toString('base64');
}
function drumLoop() {
  const beat = SR / 2, x = new Float32Array(8 * beat);
  let s = 7;
  const noise = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 31 - 1; };
  for (let b = 0; b < 8; b++) {
    let ph = 0;
    for (let i = 0; i < 0.35 * SR; i++) { const t = i / SR; ph += (2 * Math.PI * 55 * (1 + 1.5 * Math.exp(-t * 70))) / SR; x[b * beat + i] += 0.8 * Math.sin(ph) * Math.exp(-t * 9); }
    for (let i = 0; i < 0.05 * SR; i++) x[b * beat + beat / 2 + i] += 0.3 * noise() * Math.exp(-(i / SR) * 80);
  }
  return x;
}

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
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-samples'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  const allStreaming = () => page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 });
  await allStreaming();
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const right = (view) => ev((view) => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view } })), view);
  const shot = async (file, clip) => { if (!shots) return; await page.waitForTimeout(600); await page.screenshot({ path: join(SHOTS, file), ...(clip ? { clip } : {}) }); console.log(`INFO  wrote docs/screenshots/${file}`); };

  await right('agent');
  await page.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
  await page.locator('[data-webmcp-on]').click();
  await page.waitForFunction(() => window.__mc.tools.size > 0);
  const run = async (name, input) => {
    const out = await ev(async ([n, i]) => { try { return await window.__mc.tools.get(`wubl_${n}`).execute(i); } catch (e) { return JSON.stringify({ thrown: String(e?.message ?? e) }); } }, [name, input]);
    try { return JSON.parse(out); } catch { return { raw: String(out) }; }
  };

  // Music on the timeline, so there is something to freeze.
  await run('timeline', { action: 'place_scene', scene: 2, bar: 1, bars: 4 });

  // ---- 0. What was reported alongside #75: every module stopped at once during playback (a return's effect too),
  // sound gone until a reload. Now each restarts on its own, verified, and sound comes back without a reload.
  const added = await run('add_module', { track: 'A', module: 'fx-reverb' });
  check('a reverb on return A', added.ok !== false && !added.error && !added.thrown, JSON.stringify(added).slice(0, 160));
  await allStreaming();
  await ev(() => window.__wubl.togglePlay());
  await page.waitForTimeout(800);
  const n0 = await ev(() => window.__wubl.studio.devices.size);
  await ev(() => { const st = window.__wubl.studio; for (const s of [...st.devices.values()]) st.stopDevice(s, 'test: simulated fault, all at once'); });
  await page.waitForFunction(() => window.__wubl.studio.health().every((h) => h.state === 'running' || h.state === 'idle'), null, { timeout: 30000 })
    .then(() => check(`all ${n0} modules stopped at once come back on their own, no reload`, true), async () => check(`all ${n0} modules stopped at once come back on their own, no reload`, false, JSON.stringify(await ev(() => window.__wubl.studio.health().filter((h) => h.state !== 'running' && h.state !== 'idle').map((h) => `${h.kind}:${h.state}`)))));
  const lv = await run('get_levels', { seconds: 1 });
  check('get_levels hears the master again', lv.master?.out_db?.left !== null && lv.master?.out_db?.left !== undefined, JSON.stringify(lv.master ?? lv).slice(0, 160));
  await ev(() => window.__wubl.togglePlay());
  // Each module has used one of its two restarts a minute: let the window pass before the faults below.
  await page.waitForTimeout(61000);
  await allStreaming();
  // Every render goes through renderBuffers: count them (a dry run must make none).
  await ev(() => { const st = window.__wubl.studio; const f = st.renderBuffers.bind(st); window.__renders = 0; st.renderBuffers = (...a) => { window.__renders++; return f(...a); }; });

  // ---- 1. A bus that answers at once. A group holding only an empty track, with its volume automated: it goes to
  // the master ring and has nothing to wait for, and with no effects its chain answers inside `start`. The old graph
  // fired the master from there and then threw on every block ("can't access property size").
  const g = await ev(() => {
    const s = window.__wubl;
    const t = s.addTrack({ name: 'EMPTY' });
    const g = s.groupTracks([t], 'HOLD');
    const id = s.project.tracks[g].id;
    s.setAutomation(`mix:${id}`, 'volume', [{ tick: 0, value: -6 }, { tick: 3840 * 4, value: 0 }]);
    return g;
  });
  const plan = await ev(() => { const p = window.__wubl.studio.plan; return { busy: p.busy, masterRing: p.masterRing, groups: [...p.groups] }; });
  check('the group feeds the master ring (the case that used to throw)', plan.busy && plan.masterRing && plan.groups.includes(g), JSON.stringify(plan));
  errors.length = 0;
  await ev(() => window.__wubl.togglePlay());
  await page.waitForTimeout(3000);
  const sizeErrors = errors.filter((e) => /size/.test(e));
  check('playback with that group throws nothing', sizeErrors.length === 0, sizeErrors.slice(0, 2).join(' | '));
  const running = await ev(() => window.__wubl.studio.health().filter((h) => h.state !== 'running' && h.state !== 'idle').map((h) => `${h.kind}:${h.state}`));
  check('every module is running while it plays', running.length === 0, running.join(', '));
  await shot('stability-playing.png');

  // ---- 2. Freeze with that group in the project.
  const tracks = await ev(() => window.__wubl.project.tracks.flatMap((t, i) => (t.instrument && !t.group && (window.__wubl.arrangement.lanes[i]?.length ?? 0) > 0 ? [i + 1] : [])));
  const [a, b] = tracks;
  const fz = await run('track', { action: 'freeze', track: a });
  check('freeze renders and freezes the track', fz.ok === true && fz.frozen === true && fz.frames > 0, JSON.stringify(fz).slice(0, 200));
  await run('track', { action: 'unfreeze', track: a });
  await allStreaming().then(() => check('every module streams again after freeze and unfreeze', true), () => check('every module streams again after freeze and unfreeze', false));

  // ---- 3. A dry run checks a freeze and renders nothing.
  const before = await ev(() => window.__renders);
  const dry = await run('batch_edit', { dry_run: true, operations: [{ tool: 'track', input: { action: 'freeze', track: b } }] });
  const after = await ev(() => window.__renders);
  check('a dry-run freeze is checked, not rendered', dry.dry_run === true && dry.results?.[0]?.checked_only === true && after === before, `${JSON.stringify(dry).slice(0, 200)} renders ${before}→${after}`);
  const frozenAfterDry = await ev((b) => !!window.__wubl.project.tracks[b - 1].frozen, b);
  check('the dry run left the track unfrozen', !frozenAfterDry);
  const dryTransport = await run('batch_edit', { dry_run: true, operations: [{ tool: 'transport', input: { action: 'stop' } }] });
  check('a dry run refuses what it could not undo (transport)', /dry run can't undo/.test(dryTransport.error ?? dryTransport.thrown ?? JSON.stringify(dryTransport)), JSON.stringify(dryTransport).slice(0, 160));

  // ---- 4. The track's own instrument stops mid-render: the freeze fails and says why; nothing is frozen; the
  // module restarts once the render ends and the rest keep running.
  const inst = await ev((b) => window.__wubl.project.tracks[b - 1].instrument.id, b);
  const pending = ev((b) => window.__wubl.freeze(b - 1).then((r) => r), b);
  await page.waitForFunction(() => window.__wubl.studio.exporting, null, { timeout: 10000 });
  await page.waitForTimeout(150);
  await ev((id) => { const st = window.__wubl.studio; st.stopDevice(st.devices.get(id), 'test: simulated fault mid-render'); }, inst);
  const res = await pending;
  check('a freeze that lost its instrument fails at once and names it', res.ok === false && /on track \d+ stopped during the render \(test: simulated fault/.test(res.reason), JSON.stringify(res).slice(0, 240));
  check('nothing was frozen', !(await ev((b) => !!window.__wubl.project.tracks[b - 1].frozen, b)));
  await page.waitForTimeout(400);
  await shot('stability-freeze-failed.png', { x: 0, y: 820, width: 1440, height: 80 });
  await page.waitForFunction((id) => window.__wubl.studio.healthOf(id).state === 'running', inst, { timeout: 15000 })
    .then(() => check('the stopped instrument restarts after the render and runs', true), async () => check('the stopped instrument restarts after the render and runs', false, JSON.stringify(await ev((id) => window.__wubl.studio.healthOf(id), inst))));
  const others = await ev((id) => window.__wubl.studio.health().filter((h) => h.id !== id && h.state !== 'running' && h.state !== 'idle').map((h) => `${h.kind}:${h.state}`), inst);
  check('no other module stopped', others.length === 0, others.join(', '));

  // ---- 5. Another module (an effect) stops mid-render: the render stops and says which (never a mix with a
  // hole in it), and that module restarts afterwards instead of staying stopped until a reload. A whole-song render
  // goes through the return; a freeze renders only its own track (#94), so a return stopping does not touch it.
  const fxId = await ev(() => { const p = window.__wubl.project; return (p.returns ?? [])[0]?.effects[0]?.id ?? p.tracks.find((t) => t.effects.length)?.effects[0]?.id; });
  const stopMidRender = async (start) => {
    const pending = start();
    await page.waitForFunction(() => window.__wubl.studio.exporting, null, { timeout: 10000 });
    await page.waitForTimeout(150);
    await ev((id) => { const st = window.__wubl.studio; st.stopDevice(st.devices.get(id), 'test: simulated fault mid-render'); }, fxId);
    return pending;
  };
  const res2 = await stopMidRender(() => ev(() => window.__wubl.studio.renderBuffers({ endTick: 3840 * 4 }, 2, [{ only: null }]).then(() => ({ ok: true }), (e) => ({ ok: false, reason: e.message, error: e.diagnostic?.error }))));
  check('a module stopping mid-render ends the render with its name', res2.ok === false && res2.error === 'module_stopped' && /^fx-\S+ on (track \d+|return [A-H]) stopped during the render/.test(res2.reason), JSON.stringify(res2).slice(0, 200));
  await page.waitForFunction((id) => window.__wubl.studio.healthOf(id).state !== 'stopped', fxId, { timeout: 15000 }).catch(() => {});
  await allStreaming().catch(() => {});
  const res3 = await stopMidRender(() => ev((a) => window.__wubl.freeze(a - 1), a));
  check('a freeze is not ended by a module it does not use (a return effect)', res3.ok === true, JSON.stringify(res3).slice(0, 200));
  await run('track', { action: 'unfreeze', track: a });
  await page.waitForFunction((id) => window.__wubl.studio.healthOf(id).state !== 'stopped', fxId, { timeout: 15000 })
    .then(() => check('that module is restarted after the render', true), async () => check('that module is restarted after the render', false, JSON.stringify(await ev((id) => window.__wubl.studio.healthOf(id), fxId))));
  await allStreaming().then(() => check('every module streams after the failed renders, no reload', true), () => check('every module streams after the failed renders, no reload', false));
  await shot('stability-recovered.png', { x: 0, y: 820, width: 1440, height: 80 });
  await ev(() => window.__wubl.togglePlay());

  // ---- 6. Sample metadata: tempo confidence, first-hit attack, a search score with a scale.
  await ev(async (b64) => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); await window.__wubl.importSampleBytes(u.buffer, 'drum-loop-120.wav'); }, wavOf(drumLoop()));
  const info = await run('sample', { action: 'info', sample: 'drum-loop-120.wav' });
  const t = info.traits ?? {};
  check('a loop reports its tempo with a confidence', t.bpm >= 119 && t.bpm <= 121 && typeof t.bpm_confidence === 'number' && t.bpm_confidence >= 0.6, `bpm ${t.bpm} confidence ${t.bpm_confidence}`);
  check('attack is the first hit\'s and time to the loudest point is separate', typeof t.attack_ms === 'number' && t.attack_ms <= 40 && typeof t.peak_ms === 'number', `attack ${t.attack_ms} ms, peak ${t.peak_ms} ms`);
  const found = await run('sample', { action: 'search', query: 'warm soft' });
  const rel = (found.results ?? []).map((h) => h.relevance);
  check('search answers relevance on 0..1 and says how to read it', rel.length > 0 && rel.every((r) => r >= 0 && r <= 1) && /relevance 0\.\.1/.test(found.scale ?? ''), `${rel.join(', ')} · ${String(found.scale).slice(0, 60)}`);
  await right('samples');
  await page.locator('[data-samples-pane]').waitFor({ timeout: 5000 });
  await page.locator('[data-sample-search]').fill('loop');
  await page.locator('[data-sample-row] .nm', { hasText: 'drum-loop-120' }).first().click();
  await page.locator('[data-sample-detail]').waitFor({ timeout: 5000 });
  const detail = await page.locator('[data-sample-detail]').innerText();
  check('the sample pane shows the tempo confidence and the first attack', /BPM \d+%/.test(detail) && /FIRST ATTACK/.test(detail), detail.replace(/\s+/g, ' ').slice(0, 200));
  await shot('stability-sample.png', { x: 760, y: 0, width: 680, height: 900 });

  check('no page errors', errors.filter((e) => !/simulated fault|test: /.test(e)).length === 0, errors.filter((e) => !/simulated fault|test: /.test(e)).slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
process.exit(failures ? 1 : 0);
