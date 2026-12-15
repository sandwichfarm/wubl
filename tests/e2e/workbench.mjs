// Headless e2e for the module workbench. Never opens a visible window.
//
// The integrated agent (Claude Messages API, stubbed: no key, no network) writes FUZZSAW, a synth with four planted
// flaws (an aliasing naive saw, a DC offset, a note-off that cuts the sound, an unsmoothed LEVEL), tests it, reads
// its source back, patches it with exact edits, and tests, profiles and analyses the new version. Every number in a
// tool result comes from the real studio: the module runs in a quarantine frame and is measured there. Then the
// musician tests a bundled module from the BENCH pane, edits FUZZSAW by hand, and undoes it.
//
//   node tests/e2e/workbench.mjs                (expects apps/studio/dist to be built)
//   WUBL_SHOTS=1 node tests/e2e/workbench.mjs   also writes docs/screenshots/workbench-*.png
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { FUZZSAW, FUZZSAW_FIXES } from './fixtures/modules.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.WUBL_SHOTS === '1';
const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

const PASS = 'correct horse battery staple';
const results = [];
const media = [];
let kind = null;

/** The scripted model. Turn 1: write and test. Turn 2: read, patch (which retests), profile, analyse. */
function reply(body) {
  const msgs = body.messages;
  const last = msgs.at(-1);
  const blocks = Array.isArray(last.content) ? last.content.filter((b) => b.type === 'tool_result') : [];
  for (const b of blocks) {
    const parts = Array.isArray(b.content) ? b.content : [{ type: 'text', text: b.content }];
    for (const p of parts) { if (p.type === 'text') { try { results.push(JSON.parse(p.text)); } catch { results.push({ raw: p.text }); } } else media.push(p); }
  }
  const n = msgs.filter((m) => m.role === 'assistant').length;
  const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
  const msg = (content, stop) => ({ id: `msg_${n}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } });
  const r = results.at(-1);
  switch (n) {
    case 0: return msg([{ type: 'text', text: 'Writing FUZZSAW on track 5.' }, use('c1', 'create_module', { name: 'FUZZSAW', code: FUZZSAW, track: 5 })], 'tool_use');
    case 1: kind = r?.module; return msg([use('t1', 'test_module', { module: kind, attach: ['spectrum'] })], 'tool_use');
    case 2: return msg([{ type: "text", text: `Tested: ${results.find((x) => x.verdict)?.summary}.` }], "end_turn");
    case 3: return msg([use('s1', 'get_module_source', { track: 5, chain: 0 })], 'tool_use');
    case 4: return msg([{ type: 'text', text: 'Band-limiting the saw, centring it, adding a release and smoothing LEVEL.' }, use('p1', 'patch_module', { track: 5, chain: 0, edits: FUZZSAW_FIXES, note: 'polyBLEP saw, centred, 80 ms release, smoothed LEVEL' })], 'tool_use');
    case 5: return msg([use('f1', 'profile_module', { track: 5, chain: 0 })], 'tool_use');
    case 6: return msg([use('a1', 'analyse_module', { track: 5, chain: 0, notes: [57], hold_s: 0.6, attach: ['spectrum', 'waveform'] })], 'tool_use');
    default: return msg([{ type: 'text', text: `Fixed: ${results.find((x) => x.test)?.test?.summary ?? 'no test'}.` }], 'end_turn');
  }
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
  const say = async (text, done) => {
    await view('agent');
    await page.locator('[data-agent] textarea').fill(text);
    await page.locator('[data-agent] textarea').press('Enter');
    return page.waitForFunction((p) => new RegExp(p).test([...document.querySelectorAll('[data-agent] .t')].at(-1)?.textContent ?? ''), done, { timeout: 120000 }).then(() => true, () => false);
  };

  await ev(() => { window.__wubl.track = 4; });
  await view('agent');
  await page.locator('[data-vault-setup]').waitFor({ timeout: 15000 });
  await page.locator('[data-pass1]').fill(PASS);
  await page.locator('[data-pass2]').fill(PASS);
  await page.locator('[data-encrypt]').click();
  await page.locator('[data-agent] textarea').waitFor({ timeout: 15000 });

  // ---- turn 1: write and test
  check('turn 1 finished', await say('Write me a gritty saw synth on track 5 and check it.', '^Tested'));
  const created = results[0], tested = results.find((x) => x.verdict);
  check('create_module placed FUZZSAW on track 5', created?.ok === true && created.track === 5 && /^sha256:/.test(created.module), JSON.stringify(created).slice(0, 160));
  const failed = (tested?.checks ?? []).filter((c) => c.status === 'fail').map((c) => c.check).sort();
  check('test_module fails FUZZSAW on aliasing, clicks and DC', JSON.stringify(failed) === '["aliasing","clicks","dc"]', `${tested?.summary} · ${failed}`);
  const clicks = tested?.checks?.find((c) => c.check === 'clicks');
  check('the click check names the note-off and the LEVEL jumps, with a fix', /note-off C4 cuts the sound/.test(clicks?.detail ?? '') && /LEVEL/.test(clicks?.detail ?? '') && /Smoother/.test(clicks?.fix ?? ''), clicks?.detail);
  check('test_module sent a spectrum picture', media.some((m) => m.type === 'image'), `${media.length} attachments`);
  if (shots) { await view('bench'); await page.waitForTimeout(400); await page.locator('[data-bench]').screenshot({ path: join(root, 'docs/screenshots/workbench-before.png') }); }

  // ---- turn 2: read, patch, profile, analyse
  const idBefore = await ev(() => window.__wubl.project.tracks[4].instrument.id);
  await ev(() => window.__wubl.setParam(window.__wubl.project.tracks[4].instrument.id, 'cutoff', 4000));
  check('turn 2 finished', await say('Fix what the test found.', '^Fixed'));
  const src = results.find((x) => typeof x.code === 'string');
  check('get_module_source returned the code as written, v1', src?.code === FUZZSAW && src.version === 1 && src.latest === 1, `${src?.lines} lines, v${src?.version}`);
  const patched = results.find((x) => x.from_version === 1);
  console.log('INFO  patch:', JSON.stringify({ ...patched, test: { verdict: patched?.test?.verdict, summary: patched?.test?.summary } }));
  check('patch_module made v2 and swapped it in on track 5', patched?.ok === true && patched.version === 2 && patched.swapped === 1 && patched.module !== kind, `${patched?.lines}`);
  check('the patched version passes every check', patched?.test?.verdict === 'pass', patched?.test?.summary);
  check('patch_module reports what changed against v1', ['aliasing: fail → pass', 'clicks: fail → pass', 'dc: fail → pass'].every((c) => patched?.changed?.includes(c)), JSON.stringify(patched?.changed));
  const after = await ev(() => { const s = window.__wubl; const d = s.project.tracks[4].instrument; return { id: d.id, kind: d.kind, cutoff: d.params.cutoff }; });
  check('same instance, new code, params kept', after.id === idBefore && after.kind === patched?.module && after.cutoff === 4000, JSON.stringify(after));
  await page.waitForFunction((k) => window.__wubl.devices.some((d) => d.kind === k && d.status === 'streaming'), patched?.module, { timeout: 15000 })
    .then(() => check('the studio restarted track 5 with the new code', true), () => check('the studio restarted track 5 with the new code', false));
  const prof = results.find((x) => Array.isArray(x.rows));
  check('profile_module measured inside the module, per scenario and per voice', prof?.measured_in_module === true && prof.rows.length >= 5 && typeof prof.per_voice_ms === 'number', JSON.stringify(prof?.rows?.map((r) => `${r.scenario} ${r.ms_per_block}`)));
  const an = results.find((x) => x.scenario);
  check('analyse_module read pitch, harmonics and envelope', Math.abs(an?.pitch?.cents ?? 99) < 3 && an?.harmonics?.levels_db?.length === 8 && an?.envelope?.release_ms > 20, `A3 ${an?.pitch?.hz} Hz, THD ${an?.harmonics?.thd_pct}%, release ${an?.envelope?.release_ms} ms`);
  check('analyse_module sent a spectrum and a waveform', media.filter((m) => m.type === 'image').length >= 3);
  if (shots) {
    await view('bench'); await page.waitForTimeout(400);
    await page.locator('[data-bench]').screenshot({ path: join(root, 'docs/screenshots/workbench-after.png') });
    await view('agent'); await page.waitForTimeout(300);
    await page.locator('[data-agent]').screenshot({ path: join(root, 'docs/screenshots/workbench-agent.png') });
  }

  // ---- the musician: test a bundled effect from the BENCH pane
  await ev(() => { const s = window.__wubl; s.track = 1; s.deviceSlot = 1; });
  await view('bench');
  await page.locator('[data-bench-test]').click();
  await page.waitForSelector('[data-bench-verdict]', { timeout: 60000 });
  const bundled = await ev(() => ({ kind: window.__wubl.bench?.kind, verdict: window.__wubl.bench?.test?.verdict, checks: window.__wubl.bench?.test?.checks.map((c) => `${c.id}:${c.status}`) }));
  console.log('INFO  bundled:', JSON.stringify(bundled));
  check('BENCH › TEST runs on a bundled effect', bundled.kind === 'fx-filter' && !!bundled.verdict && bundled.checks.length >= 8, `${bundled.kind} ${bundled.verdict}`);
  if (shots) { await page.waitForTimeout(300); await page.locator('[data-bench]').screenshot({ path: join(root, 'docs/screenshots/workbench-bundled.png') }); }

  // ---- the musician: edit FUZZSAW's source by hand, APPLY, then undo
  await ev(() => { const s = window.__wubl; s.track = 4; s.deviceSlot = 0; });
  await page.locator('[data-bench-source]').click();
  await page.waitForFunction(() => document.querySelector('[data-bench-code]')?.value.includes('FUZZSAW'), null, { timeout: 10000 });
  const code = await page.locator('[data-bench-code]').inputValue();
  check('BENCH › SOURCE shows v2', code.includes('new Osc()') && code.includes('level.next()'));
  await page.locator('[data-bench-code]').fill(code.replace('release: 0.08', 'release: 0.25'));
  await page.locator('[data-bench-apply]').click();
  await page.waitForFunction(() => window.__wubl.bench?.version === 3 && window.__wubl.bench?.test, null, { timeout: 60000 })
    .then(() => check('APPLY made v3 and tested it', true), () => check('APPLY made v3 and tested it', false));
  const v3 = await ev(() => window.__wubl.project.tracks[4].instrument.kind);
  await ev(() => window.__wubl.undo());
  const back = await ev(() => window.__wubl.project.tracks[4].instrument.kind);
  check('undo puts v2 back on the track', back === patched?.module && v3 !== back, `${v3.slice(0, 15)} → ${back.slice(0, 15)}`);
  await page.waitForFunction((k) => window.__wubl.devices.some((d) => d.kind === k && d.status === 'streaming'), back, { timeout: 15000 })
    .then(() => check('the studio restarted v2 after the undo', true), async () => check('the studio restarted v2 after the undo', false, JSON.stringify(await ev(() => window.__wubl.devices.filter((d) => d.track === 4).map((d) => [d.kind.slice(0, 15), d.status, d.error ?? ''])))));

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
