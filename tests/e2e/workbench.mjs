// Headless e2e for the module workbench. Never opens a visible window.
//
// The integrated agent (Claude Messages API, stubbed: no key, no network) writes FUZZSAW, a synth with four planted
// flaws (an aliasing naive saw, a DC offset, a note-off that cuts the sound, an unsmoothed LEVEL), tests it, reads
// its source back, patches it with exact edits, and tests, profiles and analyses the new version. Every number in a
// tool result comes from the real studio: the module runs in a quarantine frame and is measured there. Then the
// agent A/Bs v1 against v2 at matched loudness and writes an effect from the DSP SDK (shelves, oversampled drive);
// the musician tests a bundled module from the BENCH pane, edits FUZZSAW by hand, undoes it, and forks it.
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

/** Turn 4 writes this: a 4× oversampled drive (the SDK's Oversampler) into a tilt EQ and an air shelf (its Biquad). */
const TILT = `const { runDevice, Biquad, Oversampler, Smoother, dbToGain } = wubl;
runDevice({
  name: 'TILT', role: 'effect', color: '#1FD18A',
  params: [
    { id: 'tilt', name: 'TILT', min: -6, max: 6, default: 3, unit: 'dB' },
    { id: 'air', name: 'AIR', min: 0, max: 9, default: 4, unit: 'dB' },
    { id: 'drive', name: 'DRIVE', min: 0, max: 0.5, default: 0.2 },
    { id: 'mix', name: 'MIX', min: 0, max: 1, default: 1 },
  ],
  pages: [{ name: 'MAIN', params: ['tilt', 'air', 'drive', 'mix'] }],
  create({ sampleRate }) {
    const ch = [0, 1].map(() => ({ lo: new Biquad(sampleRate, 'lowshelf', 700), hi: new Biquad(sampleRate, 'highshelf', 700), air: new Biquad(sampleRate, 'highshelf', 11000), os: new Oversampler(4) }));
    const tilt = new Smoother(3, 30, sampleRate), air = new Smoother(4, 30, sampleRate), drive = new Smoother(0.2, 20, sampleRate), mix = new Smoother(1, 20, sampleRate);
    // Shelf gains glide: coefficients follow the smoothed values every 16 samples, so moving TILT or AIR never clicks.
    const set = () => { const t = tilt.value, a = air.value; for (const c of ch) { c.lo.set('lowshelf', 700, 0.5, -t); c.hi.set('highshelf', 700, 0.5, t); c.air.set('highshelf', 11000, 0.707, a); } };
    let tick = 0; set();
    const lat = ch[0].os.latency, dry = [new Float32Array(lat + 1), new Float32Array(lat + 1)]; let w = 0;
    return {
      param(id, v) { if (id === 'tilt') tilt.target = v; else if (id === 'air') air.target = v; else if (id === 'drive') drive.target = v; else mix.target = v; },
      panic() { for (const c of ch) { c.lo.reset(); c.hi.reset(); c.air.reset(); c.os.reset(); } for (const b of dry) b.fill(0); },
      render(out, off, n, ctx) {
        const x = ctx.input;
        for (let i = 0; i < n; i++) {
          tilt.next(); air.next(); if (++tick >= 16) { tick = 0; set(); }
          const d = 1 + drive.next() * 4, m = mix.next(), g = 1 / Math.sqrt(d);
          for (let k = 0; k < 2; k++) {
            const j = (off + i) * 2 + k, v = x ? x[j] : 0, c = ch[k];
            // Drive first (oversampled), then the shelves, so the boosts don't push the shaper harder.
            const sat = c.os.process(v, (u) => Math.tanh(u * d) * g);
            const wet = c.air.process(c.hi.process(c.lo.process(sat)));
            dry[k][w] = v; const dv = dry[k][(w + 1) % (lat + 1)];
            out[j] = mix.target === 0 && m < 1e-4 ? v : dv + m * (wet - dv);
          }
          w = (w + 1) % (lat + 1);
        }
      },
    };
  },
});`;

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
    case 4: return msg([{ type: 'text', text: 'Band-limiting the saw, centring it, adding a release, smoothing LEVEL and stealing the oldest voice.' }, use('p1', 'patch_module', { track: 5, chain: 0, edits: FUZZSAW_FIXES, note: 'polyBLEP saw, centred, 80 ms release, smoothed LEVEL, oldest-first stealing' })], 'tool_use');
    case 5: return msg([use('f1', 'profile_module', { track: 5, chain: 0 })], 'tool_use');
    case 6: return msg([use('a1', 'analyse_module', { track: 5, chain: 0, notes: [57], hold_s: 0.6, attach: ['spectrum', 'waveform'] })], 'tool_use');
    case 8: return msg([use('ab', 'compare_modules', { track: 5, chain: 0, version: 1, version_b: 2, attach: ['audio'] })], 'tool_use');
    case 9: return msg([{ type: 'text', text: `Compared: ${r?.verdict ?? 'no comparison'}.` }], 'end_turn');
    case 10: return msg([use('w', 'create_module', { name: 'TILT', code: TILT, track: 2 })], 'tool_use');
    case 11: return msg([use('wt', 'test_module', { module: r?.module, attach: ['response'], expect: [{ hz: [8000, 16000], min_db: 3 }] })], 'tool_use');
    case 12: return msg([{ type: 'text', text: `TILT: ${r?.summary ?? 'no test'}.` }], 'end_turn');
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

  // ---- turn 3: A/B v1 against v2 at matched loudness
  check('turn 3 finished', await say('How does v2 sound against v1?', '^Compared'));
  const ab = results.find((x) => x.matched_gain_db !== undefined);
  console.log('INFO  compare:', JSON.stringify({ ...ab, tone_db: ab?.tone_db?.map((t) => `${t.band} ${t.db}`) }));
  check('compare_modules matched the loudness of v2 to v1 and measured the difference', typeof ab?.matched_gain_db === 'number' && ab.tone_db?.length >= 5 && typeof ab.null_db === 'number' && ab.a?.module?.includes('v1') && ab.b?.module?.includes('v2'), ab?.verdict);
  check('compare_modules made the matched audio, A then B (named to Claude, which takes no audio)', results.some((x) => /v1 \(A\), then FUZZSAW v2 \(B\) gain-matched.*not sent/.test(x.raw ?? '')));
  if (shots) { await view('bench'); await page.waitForTimeout(400); await page.locator('[data-bench-compare]').evaluate((e) => e.previousElementSibling.scrollIntoView({ block: 'start' })); await page.waitForTimeout(200); await page.locator('[data-bench]').screenshot({ path: join(root, 'docs/screenshots/workbench-compare.png') }); }

  // ---- turn 4: a module built from the SDK (Biquad shelves, Oversampler) tested with a response assertion
  check('turn 4 finished', await say('Write a tilt EQ with some air and test it.', '^TILT'));
  const tiltTest = results.findLast((x) => x.verdict);
  console.log('INFO  tilt:', JSON.stringify({ verdict: tiltTest?.verdict, summary: tiltTest?.summary, checks: tiltTest?.checks?.map((c) => `${c.check}:${c.status}`) }));
  check('an SDK-built effect passes the checks, with its air band asserted', tiltTest?.verdict === 'pass', tiltTest?.summary);
  if (shots) { await ev((k) => { const s = window.__wubl; s.track = 1; s.deviceSlot = s.project.tracks[1].effects.findIndex((e) => e?.kind === k) + 1; }, tiltTest?.module); await view('bench'); await page.waitForTimeout(400); await page.locator('[data-bench]').screenshot({ path: join(root, 'docs/screenshots/workbench-sdk.png') }); }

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

  // ---- the musician: FORK v2 into a module of its own; the track keeps v2
  await page.locator('[data-bench-source]').click();
  await page.waitForFunction(() => document.querySelector('[data-bench-code]')?.value.includes('FUZZSAW'), null, { timeout: 10000 });
  const benchBefore = await ev(() => window.__wubl.bench?.kind);
  await page.locator('[data-bench-fork]').click();
  await page.waitForFunction((k) => window.__wubl.bench?.kind !== k && window.__wubl.bench?.version === 1 && !window.__wubl.bench?.running, benchBefore, { timeout: 60000 })
    .then(() => check('FORK made a new module of its own', true), () => check('FORK made a new module of its own', false));
  const forked = await ev(() => ({ kind: window.__wubl.bench?.kind, version: window.__wubl.bench?.version, note: window.__wubl.bench?.versions?.[0]?.note, onTrack: window.__wubl.project.tracks[4].instrument.kind }));
  check('the fork is version 1 of its own line and the track still plays v2', forked.version === 1 && forked.kind !== back && forked.onTrack === back && /forked from FUZZSAW v2/.test(forked.note ?? ''), JSON.stringify(forked));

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
