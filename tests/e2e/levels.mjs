// Headless check that the agent can hear: get_levels finds a filter that lets nothing through. Never opens a visible window.
//
// The starter's SUB track (track 2: POLY → FILTER) has its filter closed the way an agent once left it, so the track
// is silent. The integrated agent (Claude Messages API, stubbed: no key, no network) is told "track 2 is silent". The
// scripted model listens with get_levels while nothing plays (told so), auditions a note (the FILTER is named as where
// the sound stops), opens the cutoff with set_param and measures again (the sound comes out). The numbers in each
// tool result come from the real studio: real device frames, the real chain, the real worklet meters.
//
//   node tests/e2e/levels.mjs                (expects apps/studio/dist to be built)
//   WUBL_SHOTS=1 node tests/e2e/levels.mjs   also writes docs/screenshots/agent-levels*.png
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
/** The closed filter: low-pass at its lowest cutoff, no resonance. */
const CLOSED = { type: 0, cutoff: 20, res: 0 };
const results = [];

/** The scripted model: listen, audition, fix the module it names, measure again. */
function reply(body) {
  const msgs = body.messages;
  const last = msgs.at(-1);
  const res = Array.isArray(last.content) ? last.content.filter((b) => b.type === 'tool_result').map((b) => JSON.parse(b.content)) : [];
  if (res.length) results.push(...res);
  const turn = msgs.filter((m) => m.role === 'assistant').length;
  const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
  const msg = (content, stop) => ({ id: `msg_${turn}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } });
  if (turn === 0) return msg([{ type: 'text', text: 'Let me listen to track 2 first.' }, use('l1', 'get_levels', { track: 2, seconds: 1 })], 'tool_use');
  if (turn === 1) return msg([{ type: 'text', text: 'Nothing is playing, so I’ll hold a note on track 2 while I listen.' }, use('l2', 'get_levels', { track: 2, audition: 48, seconds: 1.5 })], 'tool_use');
  if (turn === 2) {
    const t = res[0]?.tracks?.[0];
    return msg([{ type: 'text', text: `${t?.problem ?? 'no problem reported'}. Its cutoff is at the bottom of its range, so I’ll open it.` }, use('p1', 'set_param', { track: 2, chain: 1, param: 'cutoff', value: 1200 })], 'tool_use');
  }
  if (turn === 3) return msg([use('l3', 'get_levels', { track: 2, audition: 48, seconds: 1.5 })], 'tool_use');
  if (turn === 5) return msg([use('l4', 'get_levels', { track: 2, audition: 48, seconds: 1.5 })], 'tool_use');
  if (turn === 6) return msg([{ type: 'text', text: `Found it: ${res[0]?.tracks?.[0]?.problem ?? 'no problem reported'}.` }], 'end_turn');
  const t = res[0]?.tracks?.[0];
  const stages = (t?.stages ?? []).map((s) => `${s.title} ${s.peak_db ?? 'silence'}`).join(' → ');
  return msg([{ type: 'text', text: `Fixed: track 2 is audible again (${stages} dB, ${t?.post_fader_db} dB after the fader). fx-filter was low-pass at 20 Hz; it is at 1.2 kHz now.` }], 'end_turn');
}

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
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

  // Close track 2's filter.
  const fx = await ev((c) => {
    const s = window.__wubl; const ref = s.project.tracks[1].effects[0];
    for (const [k, v] of Object.entries(c)) s.setParam(ref.id, k, v);
    return ref.kind;
  }, CLOSED);
  check('track 2 has a filter after its instrument', fx === 'fx-filter', fx);

  await ev(() => { const s = window.__wubl; s.track = 1; s.scene = 0; s.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })); });
  await page.locator('[data-vault-setup]').waitFor({ timeout: 15000 });
  await page.locator('[data-pass1]').fill(PASS);
  await page.locator('[data-pass2]').fill(PASS);
  await page.locator('[data-encrypt]').click();
  await page.locator('[data-agent] textarea').waitFor({ timeout: 15000 });
  await page.locator('[data-agent] textarea').fill('I can’t hear track 2. Can you find out why and fix it?');
  await page.locator('[data-agent] textarea').press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-agent] .t')].at(-1)?.textContent?.startsWith('Fixed'), null, { timeout: 60000 })
    .then(() => check('agent finished its turn', true), () => check('agent finished its turn', false));

  const [idle, closed, set, open] = results;
  console.log('INFO  closed:', JSON.stringify(closed?.tracks?.[0]));
  console.log('INFO  open:  ', JSON.stringify(open?.tracks?.[0]));
  check('nothing playing: get_levels says so instead of reporting a fault', /nothing played/.test(idle?.note ?? '') && idle?.tracks?.[0]?.notes === 0, idle?.note);
  const c = closed?.tracks?.[0];
  const cInst = c?.stages?.[0]?.peak_db;
  const cFilt = c?.stages?.[1]?.peak_db;
  check('audition: the note reached the instrument and it played', c?.notes >= 1 && typeof cInst === 'number' && cInst > -40, `${c?.notes} notes, poly ${cInst} dB`);
  check('closed filter: the filter stage is far below the instrument', cFilt === null || (typeof cInst === 'number' && cInst - cFilt >= 20), `poly ${cInst} → fx-filter ${cFilt}`);
  check('closed filter: the problem names the filter at chain 1', /(lost at|because of) chain 1 \(fx-filter\)/.test(c?.problem ?? ''), c?.problem);
  check('set_param opened the cutoff', set?.ok === true && set.value === 1200, JSON.stringify(set));
  const o = open?.tracks?.[0];
  const oFilt = o?.stages?.[1]?.peak_db;
  check('open filter: sound comes through the filter and out of the strip', typeof oFilt === 'number' && oFilt > -40 && typeof o?.post_fader_db === 'number' && !/lost/.test(o?.problem ?? ''), `fx-filter ${oFilt}, post ${o?.post_fader_db}, ${o?.problem ?? 'no problem'}`);
  check('master output moved while auditioning', open?.master?.out_db?.left !== null || open?.master?.out_db?.right !== null, JSON.stringify(open?.master?.out_db));

  if (shots) {
    // Open the first audition's result so its `problem` shows, then the whole conversation.
    const tools = page.locator('[data-agent] details.tool');
    await tools.nth(1).evaluate((d) => { d.open = true; });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(root, 'docs/screenshots/agent-levels.png'), clip: { x: 760, y: 0, width: 680, height: 900 } });
  }
  // The instrument silenced by its own settings (oscillator mix all at 0, the effect left open): get_levels must blame
  // the instrument and its own settings, not the effect or the fader.
  await ev(() => { const s = window.__wubl; const id = s.project.tracks[1].instrument.id; for (const [k, v] of Object.entries({ osc1: 0, osc2: 0, sub: 0, noise: 0 })) s.setParam(id, k, v); });
  await page.locator('[data-agent] textarea').fill('Track 2 went quiet again.');
  await page.locator('[data-agent] textarea').press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-agent] .t')].at(-1)?.textContent?.startsWith('Found it'), null, { timeout: 60000 })
    .then(() => check('second turn finished', true), () => check('second turn finished', false));
  const inst = results[4]?.tracks?.[0];
  console.log('INFO  silent instrument:', JSON.stringify(inst));
  if (shots) {
    await page.locator('[data-agent] .t').last().scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(root, 'docs/screenshots/agent-levels-instrument.png'), clip: { x: 760, y: 0, width: 680, height: 900 } });
  }
  check('silent instrument: the problem names the instrument and its own settings', /notes? reached poly but it put out (only|silence)/.test(inst?.problem ?? '') && /filter cutoff/.test(inst?.problem ?? ''), inst?.problem);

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
