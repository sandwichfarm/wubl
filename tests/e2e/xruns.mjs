// Headless e2e for live XRUN reporting and the slow-module guard. Never opens a visible window.
//
// A stubbed agent writes SLOWPOKE, an instrument that burns ~90% of every block's real time. The studio measures
// each module's live render time, stops SLOWPOKE as too slow (the others keep playing), and module_health check
// reports live XRUNs with their pattern; render_preview reports its render cost.
//
//   node tests/e2e/xruns.mjs        (expects apps/studio/dist to be built)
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


  // ---- A module that takes ~90% of every block's real time: the kernel stops it, the rest keep playing.
  const SLOW = `wubl.runDevice({name:'SLOWPOKE',role:'instrument',params:[],pages:[],create({sampleRate:s}){let p=0;return{noteOn(){},noteOff(){},render(o,j,l){const t=performance.now(),w=9.5*l/512;while(performance.now()-t<w){}for(let i=j;i<j+l;i++){p+=440/s;o[2*i]=o[2*i+1]=0.05*Math.sin(6.283*p)}}}}})`;
  const [made] = await run([['create_module', { name: 'SLOWPOKE', code: SLOW, track: 6 }]]);
  check('the slow module loads (its code is valid)', made?.ok === true, JSON.stringify(made).slice(0, 200));
  await ev(() => { if (!window.__wubl.playing) window.__wubl.togglePlay(); });
  const id = await ev(() => window.__wubl.studio.health().find((h) => h.title === 'SLOWPOKE')?.id);
  const slowMs = await page.waitForFunction((id) => { const h = window.__wubl.studio.healthOf(id); return h.ms_per_block !== null && h.ms_per_block > 8 ? h.ms_per_block : false; }, id, { timeout: 15000 }).then((h) => h.jsonValue(), () => null);
  check('live ms per block is measured for each module', slowMs !== null, String(slowMs));
  const stopped = await page.waitForFunction((id) => window.__wubl.studio.healthLog.find((e) => e.id === id && e.what === 'stopped' && /too slow/.test(e.reason)), id, { timeout: 30000 }).then((h) => h.jsonValue(), () => null);
  check('a module over three quarters of the block budget is stopped as too slow', !!stopped, stopped?.reason);
  const others = await ev((id) => window.__wubl.studio.health().filter((h) => h.id !== id).every((h) => h.state === 'running' || h.state === 'idle'), id);
  check('the other modules keep running', others);
  const [health] = await run([['module_health', { action: 'check' }]]);
  const audio = health?.audio;
  check('module_health check reports live XRUNs, their pattern and a reading', audio && typeof audio.xruns_per_second === 'number' && ['none', 'one chain', 'some chains', 'buses', 'everything'].includes(audio.pattern) && typeof audio.reading === 'string' && audio.block_budget_ms > 10, JSON.stringify(audio).slice(0, 300));
  check('module rows carry live ms_per_block', health?.modules?.some((m) => typeof m.ms_per_block === 'number'));
  const x = await ev(() => window.__wubl.studio.xrunReport());
  check('the report sums module time against the block budget', x.modules_ms >= 0 && x.budget_ms > 10 && Array.isArray(x.slowest), JSON.stringify(x).slice(0, 200));
  const [prev] = await run([['render_preview', { range: { bars: [1, 2] } }]]);
  check('render_preview reports its render cost against real time', typeof prev?.render_cost === 'number' && prev.render_cost > 0, String(prev?.render_cost));
  if (errors.length) console.log('page errors:', errors.slice(0, 5).join(' | '));
  await browser.close();
} finally {
  server.kill();
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
