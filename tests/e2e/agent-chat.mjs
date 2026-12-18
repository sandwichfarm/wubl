// Headless check of the agent chat: the agent's last message is in view when a turn ends (however big the turn,
// at the full and the smallest viewport), and a turn in progress shows that it is working. Never opens a window.
// The model is stubbed (no key, no network): each scenario scripts the replies and how long each one takes.
//
//   node tests/e2e/agent-chat.mjs            (expects apps/studio/dist to be built)
//   WUBL_SHOTS=1 node tests/e2e/agent-chat.mjs   also writes docs/agent-chat/*.png
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.WUBL_SHOTS === '1';
const shotDir = join(root, 'docs/agent-chat');
if (shots) mkdirSync(shotDir, { recursive: true });
const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

const LONG = `Done. Here is what changed:\n${Array.from({ length: 8 }, (_, i) => `- step ${i + 1}: tightened the part on track ${i + 1} so the groove sits better`).join('\n')}\nTurn CUTOFF down on track 2 if it gets harsh.`;
const clip = (id, track, slot, pitch) => ({ type: 'tool_use', id, name: 'write_clip', input: { track, slot, bars: 1, notes: [{ start: 0, length: 0.5, pitch, velocity: 0.8 }] } });

/**
 * A scenario: `steps` requests that each write `calls` clips, then a final reply (`final` text, or an error status).
 * `delay` is how long each request takes.
 */
let scenario = { steps: 2, calls: 2, final: 'All set.', delay: 300 };
function reply(body) {
  const n = body.messages.filter((m) => m.role === 'assistant').length;
  const msg = (content, stop) => ({ id: `m${n}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } });
  if (n < scenario.steps) return msg([{ type: 'text', text: `Writing part ${n + 1}.` }, ...Array.from({ length: scenario.calls }, (_, k) => clip(`t${n}_${k}`, (k % 7) + 2, n + 2, 48 + k))], 'tool_use');
  return msg([{ type: 'text', text: scenario.final }], 'end_turn');
}

let page;
const ev = (fn, arg) => page.evaluate(fn, arg);
/** Where the turn's last reply sits in the log: its top must be inside it. */
const placement = () => ev(() => {
  const log = document.querySelector('[data-agent] .log');
  const r = log.querySelector('[data-reply]');
  if (!r) return null;
  const lb = log.getBoundingClientRect(), rb = r.getBoundingClientRect();
  return { top: Math.round(rb.top - lb.top), height: Math.round(lb.height), text: r.textContent.slice(0, 30) };
});
const inView = (p) => !!p && p.top >= 0 && p.top < p.height - 16;

async function turn(text) {
  const box = page.locator('[data-agent] textarea');
  await box.fill(text);
  await box.press('Enter');
}
const finished = () => page.waitForFunction(() => !document.querySelector('[data-working]') && document.querySelector('[data-agent] .go:not(.stop)'), null, { timeout: 60000 });

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });

  for (const [w, h] of [[1440, 900], [1180, 600]]) {
    const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
    page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.route('https://stub.wubl.test/**', async (route) => {
      const req = route.request();
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' };
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const body = JSON.parse(req.postData());
      await new Promise((r) => setTimeout(r, scenario.delay));
      const n = body.messages.filter((m) => m.role === 'assistant').length;
      if (scenario.status && n >= scenario.steps) return route.fulfill({ status: scenario.status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'prompt is too long: 212000 tokens > 200000 maximum' } }) });
      await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(reply(body)) });
    });
    await page.goto(`http://127.0.0.1:${PORT}/?starter`);
    await ev(() => {
      indexedDB.deleteDatabase('wubl'); localStorage.clear();
      localStorage.setItem('wubl.connections', JSON.stringify({ list: [{ id: 'c1', name: 'claude', provider: 'anthropic', model: 'claude-opus-5-5', baseURL: 'https://stub.wubl.test', effort: 'medium', color: '#FF8A3D', secret: { plain: 'sk-ant-test' } }], def: 'c1' }));
      localStorage.setItem('wubl.vault.skip', '1');
    });
    await page.reload();
    await page.mouse.click(w / 2, h / 2);
    await page.waitForFunction(() => window.__wubl?.devices.length >= 7, null, { timeout: 20000 });
    const agentView = () => ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
    await agentView();
    await page.locator('[data-agent] textarea').waitFor();
    const at = `${w}×${h}`;

    // 1. Working: while the model is asked, and while a tool runs, the log says so and it moves.
    scenario = { steps: 2, calls: 3, final: 'All set: three clips on tracks 2 to 4.', delay: 1500 };
    await turn('Write three short clips on tracks 2 to 4');
    await page.locator('[data-working]').waitFor({ timeout: 5000 });
    const working = await ev(() => {
      const row = document.querySelector('[data-working]');
      return {
        what: row.querySelector('[data-working-what]')?.textContent ?? '',
        moving: [...row.querySelectorAll('.eq i')].every((b) => b.getAnimations().some((a) => a.playState === 'running')),
        badge: !!document.querySelector('[data-agent] [data-busy]') && document.querySelector('[data-agent] [data-busy] i').getAnimations().length > 0,
        tab: !!document.querySelector('[data-tab-busy="agent"]'),
        last: document.querySelector('[data-agent] .log').lastElementChild === row,
      };
    });
    check(`${at} working: an animated row ends the log while the model is asked`, working.moving && working.last && /thinking/.test(working.what), JSON.stringify(working));
    check(`${at} working: the header and the AGENT tab show it too`, working.badge && working.tab);
    await page.waitForTimeout(1200);
    const ticking = await page.locator('[data-working-time]').textContent();
    check(`${at} working: the elapsed time counts`, /^[1-9]\d*s$/.test(ticking ?? ''), ticking);
    if (shots && w === 1440) await page.screenshot({ path: join(shotDir, 'working.png'), clip: { x: w - 680, y: 0, width: 680, height: h } });
    // Away while it works: the tab keeps showing it.
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'params' } })));
    const tabAway = await page.locator('[data-tab-busy="agent"]').count();
    check(`${at} working: the AGENT tab pulses while another view is open`, tabAway === 1);
    if (shots && w === 1440) await page.screenshot({ path: join(shotDir, 'tab-busy.png'), clip: { x: w - 330, y: 30, width: 330, height: 40 } });
    await agentView();
    await finished();
    const after = await ev(() => ({ row: !!document.querySelector('[data-working]'), badge: !!document.querySelector('[data-agent] [data-busy]'), tab: !!document.querySelector('[data-tab-busy]') }));
    check(`${at} working: all of it goes when the turn ends`, !after.row && !after.badge && !after.tab, JSON.stringify(after));
    check(`${at} the title comes from the first message`, /three short clips/i.test(await page.locator('[data-conv-title]').textContent()));
    check(`${at} small turn: the reply is in view`, inView(await placement()), JSON.stringify(await placement()));

    // 2. A big turn with a short reply: the turn card must not push the reply out of view.
    scenario = { steps: 4, calls: 8, final: 'All set: 32 clips written across tracks 2 to 8.', delay: 60 };
    await ev(() => {
      // The Collaborate proposal limit is tested separately. Allow all 32 edits here.
      window.__wubl.setAgentMode('autopilot');
      document.querySelector('[data-conv-new]').click();
    });
    await turn('Fill tracks 2 to 8 with clips');
    await finished();
    await page.waitForTimeout(300);
    let p = await placement();
    check(`${at} big turn, short reply: the reply is in view`, inView(p), JSON.stringify(p));
    const more = page.locator('[data-turn] [data-turn-more]');
    check(`${at} big turn: the card folds its calls`, (await more.count()) === 1 && (await page.locator('[data-turn] .tc').count()) === 3, await more.textContent().catch(() => ''));
    if (shots) await page.screenshot({ path: join(shotDir, `big-turn-${w}.png`), clip: { x: w - 680, y: 0, width: 680, height: h } });
    await more.click();
    check(`${at} big turn: + MORE unfolds every call`, (await page.locator('[data-turn] .tc').count()) === 32);
    await ev(() => window.__wubl.setAgentMode('collaborate'));

    // 3. A long reply after a big turn: its top is in view, the rest scrolls.
    scenario = { steps: 2, calls: 8, final: LONG, delay: 60 };
    await ev(() => document.querySelector('[data-conv-new]').click());
    await turn('Tighten every part');
    await finished();
    await page.waitForTimeout(300);
    p = await placement();
    check(`${at} long reply: its first line is in view`, inView(p) && p.text.startsWith('Done.'), JSON.stringify(p));
    if (shots && w === 1180) await page.screenshot({ path: join(shotDir, 'long-reply-1180.png'), clip: { x: w - 680, y: 0, width: 680, height: h } });

    // 4. A turn that ends in an error: the error is in view.
    scenario = { steps: 3, calls: 8, final: '', delay: 60, status: 400 };
    await ev(() => document.querySelector('[data-conv-new]').click());
    await turn('Keep going');
    await finished();
    await page.waitForTimeout(300);
    p = await placement();
    check(`${at} error ending: the error is in view`, inView(p) && /API error 400/.test(p.text), JSON.stringify(p));

    // 5. Away and back while a big turn runs: the reply is in view on return.
    scenario = { steps: 3, calls: 8, final: 'Back with you: 24 clips written.', delay: 400 };
    await ev(() => document.querySelector('[data-conv-new]').click());
    await turn('Fill it again');
    await page.waitForTimeout(200);
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'inspect' } })));
    await page.waitForFunction(() => !document.querySelector('[data-tab-busy]'), null, { timeout: 60000 });
    await agentView();
    await page.waitForTimeout(400);
    p = await placement();
    check(`${at} away and back: the reply is in view`, inView(p) && /Back with you/.test(p.text), JSON.stringify(p));

    // 6. Scrolling up mid-turn is left alone; sending again follows the log.
    scenario = { steps: 3, calls: 8, final: 'Third pass done.', delay: 700 };
    await turn('One more pass');
    await page.locator('[data-working]').waitFor();
    await ev(() => { document.querySelector('[data-agent] .log').scrollTop = 0; });
    await page.waitForTimeout(1600);
    const held = await ev(() => document.querySelector('[data-agent] .log').scrollTop);
    check(`${at} scrolling up while it works is not undone`, held < 5, `scrollTop ${held}`);
    await finished();
    check(`${at} no page errors`, errors.length === 0, errors.join(' | '));
    await context.close();
  }
  await browser.close();
} catch (e) {
  console.log('FAIL ', e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
process.exit(failures ? 1 : 0);
