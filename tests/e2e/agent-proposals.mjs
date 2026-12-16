// Headless e2e: COLLABORATE turns the agent's changes into proposals the musician accepts or rejects one by one (with
// A/B, accept-all / reject-all and undo), the agent hears what was decided, and AUTOPILOT applies directly and keeps
// going (it is sent back once to listen after changing the song). A scripted Messages API stands in for the model.
//
//   node scripts/build-devices.mjs && pnpm --filter @wubl/studio build
//   WUBL_PORT=4394 node tests/e2e/agent-proposals.mjs        (WUBL_SHOTS=1 writes docs/agent-proposals/*.png)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = join(dirname(fileURLToPath(import.meta.url)), '../..');
const root = process.env.WUBL_ROOT ? resolve(process.env.WUBL_ROOT) : here;
const shots = process.env.WUBL_SHOTS === '1';
const PORT = process.env.WUBL_PORT ?? '4394';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const shotDir = join(here, 'docs/agent-proposals');
if (shots) mkdirSync(shotDir, { recursive: true });

// ---------------------------------------------------------------- the stubbed model
let queue = [];
let onNudge = [];
const seen = [];
const userTexts = [];
function reply(body) {
  const last = body.messages.at(-1);
  if (last.role === 'user') {
    const text = typeof last.content === 'string' ? last.content : last.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    if (text) userTexts.push(text);
    if (Array.isArray(last.content)) for (const b of last.content) if (b.type === 'tool_result') {
      const call = seen.find((s) => s.id === b.tool_use_id);
      if (call) { call.result = typeof b.content === 'string' ? b.content : (b.content.find((x) => x.type === 'text')?.text ?? ''); call.error = !!b.is_error; }
    }
    if (/\[AUTOPILOT/.test(text) && onNudge.length) { queue = onNudge; onNudge = []; }
  }
  const msg = (content, stop) => ({ id: `msg_${seen.length}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } });
  const next = queue.shift();
  if (!next) return msg([{ type: 'text', text: 'Done.' }], 'end_turn');
  const id = `c${seen.length + 1}`;
  seen.push({ id, name: next[0], input: next[1] });
  return msg([{ type: 'tool_use', id, name: next[0], input: next[1] }], 'tool_use');
}

try {
  for (let i = 0; i < 300; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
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
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  await page.locator('[data-vault-setup], [data-agent] textarea').first().waitFor({ timeout: 20000 });
  if (await page.locator('[data-vault-setup]').isVisible()) {
    await page.locator('[data-pass1]').fill('correct horse battery staple');
    await page.locator('[data-pass2]').fill('correct horse battery staple');
    await page.locator('[data-encrypt]').click();
  }
  const box = page.locator('[data-agent] textarea');
  await box.waitFor({ timeout: 15000 });
  const say = async (text, calls, nudge = []) => {
    queue = calls;
    onNudge = nudge;
    const before = seen.length;
    await box.fill(text);
    await box.press('Enter');
    await page.waitForFunction(() => [...document.querySelectorAll('[data-agent] .t')].at(-1)?.textContent === 'Done.' && !document.querySelector('[data-busy]'), null, { timeout: 120000 });
    return seen.slice(before);
  };
  const shot = async (name) => {
    if (!shots) return;
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(shotDir, `${name}.png`) });
  };
  const names = () => ev(() => window.__wubl.project.tracks.map((t) => t.name));
  const pending = () => page.locator('[data-proposal][data-status="pending"]').count();

  await say('warm up', []);
  check('the studio starts in COLLABORATE', (await ev(() => window.__wubl.agentMode)) === 'collaborate');
  const names0 = await names();

  // ---- COLLABORATE: three changes, each a proposal, all playing at once.
  const r1 = await say('tighten the low end and slow it down a touch', [
    ['set_track', { track: 2, name: 'LOW END', volume_db: -4 }],
    ['transport', { action: 'tempo', bpm: 96 }],
    ['set_track', { track: 3, name: 'KEYS SOFT', volume_db: -9 }],
    ['render_preview', { range: { scene: 1 }, tail: 0 }],
  ]);
  const res = r1.map((c) => (c.result ? JSON.parse(c.result) : null));
  check('each edit came back to the agent as a pending proposal', res.slice(0, 3).every((r) => r?.proposal?.status === 'pending') && res[0].proposal.id === 1 && res[2].proposal.id === 3, JSON.stringify(res.slice(0, 3).map((r) => r?.proposal?.id)));
  check('listening is not a proposal', !r1[3].error && !res[3]?.proposal);
  const n1 = await names();
  check('the proposed changes play at once (applied live)', n1[1] === 'LOW END' && n1[2] === 'KEYS SOFT' && (await ev(() => window.__wubl.project.bpm)) === 96, `${n1.join(',')} · ${await ev(() => window.__wubl.project.bpm)}`);
  check('the PROPOSALS pane lists three pending changes', (await pending()) === 3);
  check('the summary names the tracks and tempo', /3 changes.*2 LOW END, 3 KEYS SOFT.*tempo/.test((await page.locator('[data-proposals-summary]').textContent()) ?? ''), await page.locator('[data-proposals-summary]').textContent());
  check('the affected tracks are highlighted in the groove', (await page.locator('[data-proposed]').count()) === 2);
  await shot('1-collab-proposals');

  // ---- A/B one proposal: hear the project without it, then with it again.
  await page.locator('[data-proposal-ab="1"]').click();
  const without = await names();
  await shot('2-ab-without');
  await page.locator('[data-proposal-ab="1"]').click();
  check('A/B takes the change out and puts it back', without[1] === names0[1] && without[2] === 'KEYS SOFT' && (await names())[1] === 'LOW END', `${without[1]} → ${(await names())[1]}`);

  // ---- The musician accepts the tempo and rejects the first change (made before it).
  await page.locator('[data-proposal-accept="2"]').click();
  await page.locator('[data-proposal-reject="1"]').click();
  const n2 = await names();
  check('rejecting #1 takes only that change out; #3 and the accepted tempo stay', n2[1] === names0[1] && n2[2] === 'KEYS SOFT' && (await ev(() => window.__wubl.project.bpm)) === 96, n2.join(','));
  check('statuses show KEPT and REJECTED', (await page.locator('[data-proposal="2"]').getAttribute('data-status')) === 'accepted' && (await page.locator('[data-proposal="1"]').getAttribute('data-status')) === 'rejected');
  await shot('3-accept-reject');

  // ---- One-click undo of that reject brings the change back as pending.
  await page.locator('[data-proposals-undo]').click();
  check('UNDO brings the rejected change back, pending again', (await names())[1] === 'LOW END' && (await page.locator('[data-proposal="1"]').getAttribute('data-status')) === 'pending');
  await page.locator('[data-proposal-reject="1"]').click();
  check('rejected again', (await names())[1] === names0[1]);

  // ---- The agent sees the decisions: in its next message and through the proposals tool.
  const r2 = await say('what did I keep?', [['proposals', {}]]);
  const note = userTexts.find((t) => t.includes('what did I keep?')) ?? '';
  check('the next message tells the agent what was accepted and rejected', /accepted #2/.test(note) && /rejected \(taken back out\) #1/.test(note) && /1 still pending/.test(note), note.slice(0, 200));
  const list = JSON.parse(r2[0]?.result ?? '{}');
  check('proposals lists each status', list.proposals?.map((p) => p.status).join(',') === 'rejected,accepted,pending', JSON.stringify(list.proposals?.map((p) => [p.id, p.status])));

  // ---- Past the limit the agent must stop and ask.
  const many = Array.from({ length: 12 }, (_, i) => ['set_track', { track: 1 + (i % 4), volume_db: -10 - i }]);
  const r3 = await say('push everything down', many);
  check('COLLABORATE stops the agent once 12 changes wait for review', r3.at(-1)?.error && /Stop here/.test(r3.at(-1)?.result ?? '') && r3.slice(0, 11).every((c) => !c.error), r3.at(-1)?.result?.slice(0, 120));
  check('12 pending', (await pending()) === 12);
  await page.locator('[data-proposals-reject-all]').click();
  check('REJECT ALL takes every pending change out', (await pending()) === 0 && (await names())[2] === names0[2] && (await ev(() => window.__wubl.project.bpm)) === 96, (await names()).join(','));
  await shot('4-reject-all');

  // ---- AUTOPILOT: applied directly, no proposals, and sent back to listen after changing the song.
  await page.locator('[data-mode="autopilot"]').click();
  const decided = await ev(() => window.__wubl.proposals.length);
  const r4 = await say('finish the arrangement', [['set_track', { track: 4, name: 'PAD WIDE', volume_db: -7 }]], [['render_preview', { range: { scene: 1 }, tail: 0 }]]);
  const out4 = JSON.parse(r4[0]?.result ?? '{}');
  check('AUTOPILOT applies directly: no proposal', !out4.proposal && (await names())[3] === 'PAD WIDE' && (await ev(() => window.__wubl.proposals.length)) === decided);
  check('AUTOPILOT was sent back to listen and did (render_preview after the edit)', userTexts.some((t) => /\[AUTOPILOT/.test(t)) && r4[1]?.name === 'render_preview' && !r4[1]?.error, r4.map((c) => c.name).join(' → '));
  check('a plain undo takes the autopilot change back', await ev(() => { window.__wubl.undo(); return window.__wubl.project.tracks[3].name; }) !== 'PAD WIDE');
  await ev(() => window.__wubl.redo());
  await shot('5-autopilot');
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
