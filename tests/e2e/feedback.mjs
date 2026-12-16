// The feedback loop, end to end in a real (headless) studio: objectives with explicit directions read through the
// metric registry, renders that explain the stereo image by band and track and read masking over time, module
// health with automatic restarts and RECOVER, and statistical profiling. The agent is a stub that plays queued tool
// calls; every result comes from the studio.
//
//   node tests/e2e/feedback.mjs                       (after pnpm build)
//   WUBL_SHOTS=1 node tests/e2e/feedback.mjs          also writes docs/screenshots/feedback-*.png
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.WUBL_SHOTS === '1';
const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const PASS = 'correct horse battery staple';

const queue = [];
const results = [];
let turn = 0;
let done = 0;
function reply(body) {
  const last = body.messages.at(-1);
  if (Array.isArray(last?.content)) for (const b of last.content) if (b.type === 'tool_result') {
    const parts = Array.isArray(b.content) ? b.content : [{ type: 'text', text: b.content }];
    for (const p of parts) if (p.type === 'text') { try { results.push(JSON.parse(p.text)); } catch { results.push({ raw: p.text }); } }
  }
  const msg = (content, stop) => ({ id: `msg_${++turn}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } });
  const next = queue.shift();
  if (next) return msg([{ type: 'tool_use', id: `t${turn}`, name: next[0], input: next[1] }], 'tool_use');
  done++;
  return msg([{ type: 'text', text: `DONE ${turn}` }], 'end_turn');
}

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1240 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('https://stub.wubl.test/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' } });
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'request-id': 'req_stub' }, body: JSON.stringify(reply(JSON.parse(req.postData()))) });
  });
  await page.goto(`http://127.0.0.1:${PORT}/?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); });
  await page.evaluate(() => localStorage.setItem('wubl.agent', JSON.stringify({ apiKey: 'sk-ant-test', model: 'claude-opus-5-5', effort: 'medium', baseURL: 'https://stub.wubl.test' })));
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const view = (v) => ev((v) => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: v } })), v);
  const run = async (calls) => {
    const from = results.length;
    queue.push(...calls);
    await view('agent');
    await page.locator('[data-agent] textarea').fill(`run ${calls.map((c) => c[0]).join(', ')}`);
    await page.locator('[data-agent] textarea').press('Enter');
    const want = done + 1;
    for (let t = 0; done < want && t < 1800; t++) await new Promise((r) => setTimeout(r, 100));
    await page.waitForTimeout(150);
    return results.slice(from);
  };
  await view('agent');
  await page.locator('[data-vault-setup]').waitFor({ timeout: 15000 });
  await page.locator('[data-pass1]').fill(PASS);
  await page.locator('[data-pass2]').fill(PASS);
  await page.locator('[data-encrypt]').click();

  // ---- 1. Objectives: directions, aliases, tolerances, advice
  const [metrics, started] = await run([
    ['objective', { action: 'metrics' }],
    ['objective', { action: 'start', goal: 'more punch in the groove without getting louder', patience: 2,
      evaluate: ['transient punch', 'keep loudness consistent', 'true peak below -1', { metric: 'crest', direction: 'min', min: 6, weight: 2 }, 'groove feel'],
      preserve: ['main melody', { metric: 'centroid', tolerance: 8 }] }],
  ]);
  check('objective metrics lists crest with its aliases and directions', metrics?.metrics?.some((m) => m.id === 'crest' && m.aliases.includes('crest factor') && m.directions.includes('min')), JSON.stringify(metrics?.metrics?.find((m) => m.id === 'crest'))?.slice(0, 120));
  const byText = (t) => started?.criteria?.find((c) => c.criterion === t);
  check('loudness is preserved, not "higher is better"', /lufs .*preserve/.test(byText('keep loudness consistent')?.measured_by ?? ''), byText('keep loudness consistent')?.measured_by);
  check('"true peak below -1" reads as a ceiling', /at most -1/.test(byText('true peak below -1')?.measured_by ?? ''), byText('true peak below -1')?.measured_by);
  check('"transient punch" is measured by crest factor, increase', /^crest .*increase/.test(byText('transient punch')?.measured_by ?? ''), byText('transient punch')?.measured_by);
  check('"groove feel" is left to the ears', byText('groove feel')?.measured_by === 'your ears (judged)');
  const it = await run([
    ['objective', { action: 'iterate', note: 'listened only: nothing changed', judged: { 'groove feel': 'same: untouched' } }],
    ['objective', { action: 'iterate', note: 'still nothing changed', judged: { 'groove feel': 'same' } }],
  ]);
  const last = it.at(-1);
  check('an unchanged iteration reads as within noise / held', last?.criteria?.some((c) => c.verdict === 'within noise') && last?.criteria?.some((c) => c.verdict === 'held'), JSON.stringify(last?.criteria?.map((c) => c.verdict)));
  check('two iterations without real change advise a different approach', last?.advice?.some((a) => /changed nothing beyond measurement noise/.test(a)), JSON.stringify(last?.advice));
  if (shots) { await view('brief'); await page.waitForTimeout(400); await page.locator('[data-objective]').first().screenshot({ path: join(root, 'docs/screenshots/feedback-objective.png') }); }
  await run([['objective', { action: 'abandon' }]]);

  // ---- 2. Stereo by band and track, masking over time
  const [preview, stereo, mask] = await run([['render_preview', {}], ['analyse_audio', { what: 'stereo' }], ['analyse_audio', { what: 'masking' }]]);
  check('render_preview explains the width by band and track', typeof preview?.stereo?.reading === 'string' && /below 250 Hz/.test(preview.stereo.reading), preview?.stereo?.reading);
  check('analyse_audio stereo has width, correlation and mono loss per band and the tracks\' shares', stereo?.by_band?.length === 7 && stereo.by_band.every((b) => 'correlation' in b && 'mono_loss_db' in b) && stereo?.by_track?.length > 1, JSON.stringify(stereo?.by_track?.slice(0, 2)));
  check('masking over time reads simultaneity, gap and attacks', Array.isArray(mask?.in_time) && (mask.in_time.length === 0 || ('simultaneous' in mask.in_time[0] && 'gap_db' in mask.in_time[0] && 'attacks_together' in mask.in_time[0])), JSON.stringify(mask?.in_time?.[0])?.slice(0, 200));
  const again = (await run([['render_preview', {}]]))[0];
  check('rendering the same music again reuses the render', typeof again?.reused === 'string', again?.reused);
  if (shots) { await view('ears'); await page.waitForTimeout(500); await page.locator('[data-ears-stereo]').evaluate((e) => e.previousElementSibling.scrollIntoView({ block: 'start' })); await page.waitForTimeout(200); await page.screenshot({ path: join(root, 'docs/screenshots/feedback-ears.png'), clip: { x: 760, y: 0, width: 680, height: 1240 } }); }

  // ---- 3. Module health: a stop restarts on its own; repeated stops give up; RECOVER brings it back
  const id = await ev(() => window.__wubl.project.tracks[1].instrument.id);
  const stop = (why) => ev(([id, why]) => { const st = window.__wubl.studio; st.stopDevice(st.devices.get(id), why); }, [id, why]);
  await stop('test: simulated fault');
  await page.waitForFunction((id) => window.__wubl.studio.healthOf(id).state === 'running', id, { timeout: 15000 })
    .then(() => check('a stopped module restarts on its own and is verified running', true), async () => check('a stopped module restarts on its own and is verified running', false, JSON.stringify(await ev((id) => window.__wubl.studio.healthOf(id), id))));
  for (let i = 0; i < 3; i++) { await page.waitForFunction((id) => window.__wubl.studio.devices.get(id)?.ready, id, { timeout: 15000 }).catch(() => {}); await stop(`test: fault ${i + 2}`); await page.waitForTimeout(900); }
  const gaveUp = await ev(() => window.__wubl.studio.healthLog.some((e) => e.what === 'gave up'));
  check('a module that keeps failing is left stopped (gave up)', gaveUp);
  const [health] = await run([['module_health', { action: 'check' }]]);
  check('module_health check names the stopped module and suggests recover', /not running/.test(health?.summary ?? '') && health?.next === 'module_health recover', health?.summary);
  if (shots) { await page.locator('[data-module-health]').evaluate((e) => e.closest('footer').scrollIntoView()); await page.screenshot({ path: join(root, 'docs/screenshots/feedback-health.png'), clip: { x: 0, y: 1180, width: 1440, height: 60 } }); }
  await page.locator('[data-module-health] button').click();
  await page.waitForFunction((id) => window.__wubl.studio.healthOf(id).state === 'running', id, { timeout: 15000 })
    .then(() => check('RECOVER reloads it and verifies blocks come back', true), () => check('RECOVER reloads it and verifies blocks come back', false));
  const [listen] = await run([['module_health', { action: 'listen', seconds: 1 }]]);
  check('module_health listen tells silent music from a silent renderer', listen?.tracks?.length > 0 && listen.tracks.every((t) => ['sounding', 'silent music', 'renderer silent', 'not running', 'cannot tell'].includes(t.verdict)), JSON.stringify(listen?.tracks?.map((t) => `${t.name}:${t.verdict}`)));

  // ---- 4. Statistical profiling
  const [prof] = await run([['profile_module', { track: 2, chain: 0, reps: 5 }]]);
  check('profile rows carry median, percentiles and an interval', prof?.rows?.every((r) => r.runs === 5 && r.ci95?.length === 2 && r.p10 <= r.ms_per_block && r.ms_per_block <= r.p90 + 1e-9), JSON.stringify(prof?.rows?.[1]));
  check('per-voice cost comes with its interval and significance', typeof prof?.per_voice?.significant === 'boolean' && prof.per_voice.ci95.length === 2, JSON.stringify(prof?.per_voice));
  if (shots) { await view('bench'); await page.waitForTimeout(400); await page.locator('[data-bench]').screenshot({ path: join(root, 'docs/screenshots/feedback-profile.png') }); }

  check('no page errors', errors.filter((e) => !/simulated fault|test: fault/.test(e)).length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
process.exit(failures ? 1 : 0);
