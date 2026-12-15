// Headless check of the studio's agent features in the built studio. Never opens a visible window.
//
//  1. The integrated agent (Claude Messages API, stubbed here: no key, no network) writes a broken module that
//     quarantine refuses, gets the reason back, writes a working one that lands on track 6, writes a clip and
//     launches it, and the module is heard on the meters. The bytes survive a reload.
//  3. Desktop: the real local MCP endpoint (apps/desktop/mcp.cjs) with this page standing in for the Electron
//     window (the preload's IPC relay is replaced by a direct call); an MCP client over HTTP drives the studio.
//  2. WebMCP (experimental, browser only), against a stub `document.modelContext`: the tools register with the
//     right hints, run, and are withdrawn when it is turned off. Whether this Chromium has WebMCP natively is reported.
//
//   node tests/e2e/agent.mjs            (expects apps/studio/dist to be built)
//   WUBL_SHOTS=1 node tests/e2e/agent.mjs   also writes docs/screenshots/agent-*.png
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { EXAMPLE_MODULE } from '../../apps/studio/src/agent/prompt.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.WUBL_SHOTS === '1';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

// A module that answers the handshake and renders silence fine, but goes NaN as soon as it is played.
const BROKEN = EXAMPLE_MODULE.replace("name: 'SOFTSAW'", "name: 'BROKEN'").replace('const y = filter.lp * level;', 'const y = filter.lp * level / 0 * 0;');

/** The scripted model: each request gets the next reply, chosen by what the conversation holds so far. */
function reply(body) {
  const msgs = body.messages;
  const lastUser = msgs.at(-1);
  const results = Array.isArray(lastUser.content) ? lastUser.content.filter((b) => b.type === 'tool_result') : [];
  const toolUses = msgs.filter((m) => m.role === 'assistant').length;
  const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
  const msg = (content, stop) => ({ id: `msg_${toolUses}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } });
  if (toolUses === 0) return msg([{ type: 'text', text: 'I’ll write a soft saw synth for track 6.' }, use('t1', 'create_module', { name: 'BROKEN', code: BROKEN, track: 6 })], 'tool_use');
  if (toolUses === 1) return msg([{ type: 'text', text: `That one was refused: ${JSON.parse(results[0].content).reason}. Fixing the output stage.` }, use('t2', 'create_module', { name: 'SOFTSAW', code: EXAMPLE_MODULE, track: 6 })], 'tool_use');
  if (toolUses === 2) {
    const notes = [57, 60, 64, 67, 64, 60, 57, 52].map((pitch, i) => ({ start: i * 0.5, length: 0.45, pitch, velocity: 0.85 }));
    return msg([use('t3', 'write_clip', { track: 6, slot: 1, bars: 1, notes }), use('t4', 'transport', { action: 'launch_clip', track: 6, slot: 1 })], 'tool_use');
  }
  return msg([{ type: 'text', text: 'SOFTSAW is on track 6 with an arpeggio in slot 1, playing now. Turn CUTOFF (Q) to open it up.' }], 'end_turn');
}

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch('http://127.0.0.1:4317/')).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const requests = [];
  await page.route('https://stub.wubl.test/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' } });
    const body = JSON.parse(req.postData());
    requests.push({ url: req.url(), headers: await req.allHeaders(), body });
    await route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'request-id': 'req_stub' }, body: JSON.stringify(reply(body)) });
  });

  // Real Chromium: is WebMCP there without a flag? (Reported, not required.)
  await page.goto('http://127.0.0.1:4317/?starter');
  const native = await page.evaluate(() => ({ doc: 'modelContext' in document, nav: 'modelContext' in navigator }));
  console.log(`INFO  native WebMCP in this Chromium: document.modelContext ${native.doc}, navigator.modelContext ${native.nav}`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); });
  await page.evaluate(() => localStorage.setItem('wubl.agent', JSON.stringify({ apiKey: 'sk-ant-test', model: 'claude-opus-5-5', effort: 'medium', baseURL: 'https://stub.wubl.test' })));
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 20000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // Open the AGENT view and ask.
  await ev(() => { const s = window.__wubl; s.track = 5; s.scene = 0; s.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })); });
  await page.locator('[data-agent] textarea').fill('Write a soft saw synth for track 6 and play an arpeggio on it.');
  // Typing in the box must not trigger studio keys (SPACE plays, 2 switches to the timeline).
  const viewBefore = await ev(() => window.__wubl.layout.centre.view);
  await page.locator('[data-agent] textarea').press('End');
  await page.keyboard.type(' 2');
  const keysLeftAlone = await ev((v) => !window.__wubl.playing && window.__wubl.layout.centre.view === v, viewBefore);
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.locator('[data-agent] textarea').press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-agent] .t')].at(-1)?.textContent?.includes('playing now'), null, { timeout: 60000 })
    .then(() => check('agent finished its turn', true), () => check('agent finished its turn', false));

  check('four requests to the Messages API', requests.length === 4, `${requests.length}`);
  const first = requests[0];
  check('request carries the key, model, tools and fallbacks', first?.headers.authorization === 'Bearer sk-ant-test' && first.body.model === 'claude-opus-5-5' && first.body.tools?.some((t) => t.name === 'create_module') && first.body.fallbacks === 'default' && /server-side-fallback-2026-07-01/.test(first.headers['anthropic-beta'] ?? ''),
    `${first?.body.tools?.length} tools · beta ${first?.headers['anthropic-beta']} · fb ${first?.body.fallbacks}`);
  const refused = requests[1] ? JSON.parse(requests[1].body.messages.at(-1).content[0].content) : {};
  check('broken module refused in quarantine, reason sent back', refused.ok === false && /not finite/.test(refused.reason ?? ''), refused.reason);
  check('refused module never reached a track', !(await ev(() => window.__wubl.project.tracks.some((t) => [t.instrument, ...t.effects].some((d) => d && window.__wubl.loaded.find((m) => m.address === d.kind)?.title === 'BROKEN')))));
  const placed = requests[2] ? JSON.parse(requests[2].body.messages.at(-1).content[0].content) : {};
  check('working module placed on track 6', placed.ok === true && placed.track === 6 && placed.role === 'instrument' && placed.peak > 0.01, `peak ${placed.peak}`);
  const t6 = await ev(() => { const t = window.__wubl.project.tracks[5]; return { kind: t.instrument?.kind, name: t.name, clip: t.slots[0]?.notes.length }; });
  check('track 6 holds the written module by content hash', /^sha256:[0-9a-f]{64}$/.test(t6.kind ?? ''), t6.kind);
  check('clip written', t6.clip === 8, `${t6.clip} notes`);
  check('typing in the agent box left the studio keys alone', keysLeftAlone);
  await page.waitForFunction((k) => window.__wubl.devices.some((d) => d.kind === k && d.status === 'streaming'), t6.kind, { timeout: 15000 })
    .then(() => check('written module streams', true), () => check('written module streams', false));
  const peak = await ev(async () => { let p = 0; const t0 = performance.now(); while (performance.now() - t0 < 2500) { p = Math.max(p, window.__wubl.meters.peaks[5]); await new Promise((r) => setTimeout(r, 25)); } return p; });
  check('track 6 is heard playing', peak > 0.01, `peak ${peak.toFixed(3)}`);
  const stored = await ev(() => new Promise((res) => { const r = indexedDB.open('wubl-modules'); r.onsuccess = () => { const q = r.result.transaction('bytes').objectStore('bytes').getAllKeys(); q.onsuccess = () => res(q.result); }; }));
  check('only the module that passed is kept', stored.length === 1 && stored[0] === t6.kind, `${stored.length} stored`);
  const listed = await ev(() => window.__wubl.loaded.find((m) => m.local)?.title);
  check('written module listed in the browser', listed === 'SOFTSAW', listed);
  await page.waitForTimeout(400);
  if (shots) {
    await page.screenshot({ path: join(root, 'docs/screenshots/agent-conversation.png') });
    await page.locator('[data-agent] details.tool').nth(0).click();
    await page.waitForTimeout(150);
    await page.screenshot({ path: join(root, 'docs/screenshots/agent-refused.png') });
  }

  // The bytes live in this profile: after a reload the module mounts again without the agent.
  await ev(() => { if (window.__wubl.playing) window.__wubl.togglePlay(); });
  await page.waitForTimeout(600); // the project saves 400 ms after an edit
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction((k) => window.__wubl?.devices.some((d) => d.kind === k && d.status === 'streaming'), t6.kind, { timeout: 20000 })
    .then(() => check('written module comes back after a reload', true), () => check('written module comes back after a reload', false));

  // ---- Other providers: each one's real default endpoint (intercepted), one tool call each through the shared loop.
  const PROV = [
    ['openrouter', 'https://openrouter.ai/api/v1', 'sk-or-test'], ['openai', 'https://api.openai.com/v1', 'sk-test'],
    ['gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', 'AIza-test'], ['xai', 'https://api.x.ai/v1', 'xai-test'],
    ['groq', 'https://api.groq.com/openai/v1', 'gsk_test'], ['mistral', 'https://api.mistral.ai/v1', 'mi-test'],
    ['deepseek', 'https://api.deepseek.com/v1', 'ds-test'], ['ollama', 'http://localhost:11434/v1', ''],
    ['custom', 'https://llm.example.test/v1', ''],
  ];
  const seen = [];
  // OpenRouter's in-flight credit budget: the first request is refused once (it must be waited out, not end the
  // turn); `refuse` makes every request fail with a 402 that waiting cannot fix.
  const flaky = { inFlight: 1, refuse: false, refused: 0, cut: 0 };
  await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  await page.route((u) => PROV.some(([, base]) => u.href.startsWith(base)), async (route) => {
    const req = route.request();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.url().endsWith('/models')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ data: [{ id: 'model-b' }, { id: 'model-a' }] }) });
    const body = JSON.parse(req.postData());
    const hdr = await req.allHeaders();
    if (req.url().startsWith('https://openrouter.ai/') && (flaky.inFlight > 0 || flaky.refuse)) {
      const inFlight = !flaky.refuse;
      if (inFlight) flaky.inFlight--; else flaky.refused++;
      const error = inFlight
        ? { code: 402, message: 'This request would exceed your available credits given your current in-flight requests. Retry after in-flight requests settle, or add credits.', metadata: { limit_source: 'openrouter_in_flight_budget', reason: 'in_flight_budget_exhausted' } }
        : { code: 402, message: 'Insufficient credits. Add more using https://openrouter.ai/credits', metadata: { limit_source: 'openrouter_credits' } };
      return route.fulfill({ status: 402, headers: { ...cors, 'access-control-expose-headers': 'retry-after', ...(inFlight ? { 'retry-after': '1' } : {}), 'content-type': 'application/json' }, body: JSON.stringify({ error }) });
    }
    seen.push({ url: req.url(), auth: hdr.authorization, body });
    const bpm = 100 + seen.length;
    const done = body.messages.at(-1).role === 'tool';
    const usage = req.url().startsWith('https://openrouter.ai/') ? { prompt_tokens: 2000, completion_tokens: 40, cost: 0.005, prompt_tokens_details: { cached_tokens: 1500 } } : undefined;
    if (flaky.cut > 0) {
      // Cut off by the output cap in the middle of a tool call: the call must not stay in the history.
      flaky.cut--;
      const message = { role: 'assistant', content: 'Writing it now', tool_calls: [{ id: 'cut1', type: 'function', function: { name: 'create_module', arguments: '{"name":"HALF","code":"export def' } }] };
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'x', choices: [{ index: 0, message, finish_reason: 'length' }], usage }) });
    }
    const message = done ? { role: 'assistant', content: `done at ${body.messages.at(-1).content.match(/"bpm":(\d+)/)?.[1]} bpm` }
      : { role: 'assistant', content: null, tool_calls: [{ id: `c${seen.length}`, type: 'function', function: { name: 'transport', arguments: JSON.stringify({ action: 'tempo', bpm }) } }] };
    await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'x', choices: [{ index: 0, message, finish_reason: done ? 'stop' : 'tool_calls' }], ...(usage ? { usage } : {}) }) });
  });
  for (const [id, base, key] of PROV) {
    const from = seen.length;
    await page.locator('[data-agent] details.set summary', { hasText: 'MODEL' }).evaluate((el) => { el.parentElement.open = true; });
    await page.locator('[data-provider]').selectOption(id);
    await page.locator('[data-agent] details.set summary', { hasText: 'MODEL' }).evaluate((el) => { el.parentElement.open = true; });
    if (key) await page.locator('[data-key]').fill(key), await page.locator('[data-key]').press('Tab');
    if (id === 'custom') {
      await page.locator('[data-endpoint]').fill(base); await page.locator('[data-endpoint]').press('Tab');
      const still = await page.locator('[data-model]').isVisible();
      check('MODEL section stays open while it is edited', still);
      await page.locator('[data-agent] details.set summary', { hasText: 'MODEL' }).evaluate((el) => { el.parentElement.open = true; });
      await page.locator('[data-model]').fill('my-model'); await page.locator('[data-model]').press('Tab');
    }
    const texts = await page.locator('[data-agent] .t').count();
    await page.locator('[data-agent] textarea').fill(`set the tempo via ${id}`);
    await page.locator('[data-agent] textarea').press('Enter');
    const ok = await page.waitForFunction((n) => document.querySelectorAll('[data-agent] .t').length > n && /done at \d+ bpm/.test([...document.querySelectorAll('[data-agent] .t')].at(-1).textContent), texts, { timeout: 15000 }).then(() => true, () => false);
    const mine = seen.slice(from);
    const bpm = await ev(() => window.__wubl.project.bpm);
    const schemaOk = id !== 'gemini' || !JSON.stringify(mine[0]?.body.tools ?? []).match(/additionalProperties|exclusiveMinimum|maxLength|maxItems/);
    check(`provider ${id}: tool loop through ${base}`, ok && mine.length === 2 && mine.every((r) => r.url === `${base}/chat/completions`) && (key ? mine[0].auth === `Bearer ${key}` : !mine[0].auth) && mine[0].body.tools.length >= 12 && bpm === 100 + from + 1 && schemaOk,
      `${mine.length} requests · model ${mine[0]?.body.model} · ${bpm} bpm`);
    if (id === 'openrouter') {
      const errs = await page.locator('[data-agent] .err').count();
      const meter = await page.locator('[data-usage-turn]').textContent().catch(() => '');
      const reqs = await page.locator('[data-req]').allTextContents();
      check('openrouter: the in-flight 402 is waited out and the turn finishes', flaky.inFlight === 0 && ok && errs === 0, `${errs} errors`);
      check('openrouter: max_tokens caps the credit hold; others send none', mine.every((r) => r.body.max_tokens === 8192), String(mine[0]?.body.max_tokens));
      check('token meters: each request, the turn and the conversation', reqs.length >= 2 && /↑2\.0k \(1\.5k cached\) ↓40 · \$0\.0050/.test(reqs[0]) && /↻1/.test(reqs[0]) && /TURN ↑4\.0k ↓80 · \$0\.010/.test(meter ?? ''),
        `${reqs[0]} | ${meter}`);
      const toolTok = await page.locator('[data-tool-tokens]').last().textContent();
      if (shots) await page.locator('[data-agent]').screenshot({ path: join(root, 'docs/screenshots/agent-usage.png') });
      check('each tool call shows the tokens its arguments and result add', /^~\d/.test(toolTok ?? ''), toolTok ?? '');
    } else check(`provider ${id}: no max_tokens sent`, mine.every((r) => r.body.max_tokens === undefined));
  }
  // A 402 that waiting cannot fix (empty balance) fails at once, without retries.
  {
    const openModelNow = () => page.locator('[data-agent] details.set summary', { hasText: 'MODEL' }).evaluate((el) => { el.parentElement.open = true; });
    await openModelNow();
    await page.locator('[data-provider]').selectOption('openrouter');
    flaky.refuse = true;
    const errs = await page.locator('[data-agent] .err').count();
    const t0 = Date.now();
    await page.locator('[data-agent] textarea').fill('one more');
    await page.locator('[data-agent] textarea').press('Enter');
    const shown = await page.waitForFunction((n) => document.querySelectorAll('[data-agent] .err').length > n, errs, { timeout: 10000 }).then(() => true, () => false);
    const text = await page.locator('[data-agent] .err').last().textContent();
    check('openrouter: an empty-balance 402 fails at once, unretried', shown && flaky.refused === 1 && Date.now() - t0 < 5000 && /Insufficient credits/.test(text ?? ''), `${flaky.refused} tries · ${text}`);
    flaky.refuse = false;

    // A reply cut off mid tool call ends the turn; the next message still goes through, with no unanswered call.
    flaky.cut = 1;
    const errs2 = await page.locator('[data-agent] .err').count();
    await page.locator('[data-agent] textarea').fill('write a long module');
    await page.locator('[data-agent] textarea').press('Enter');
    const cutShown = await page.waitForFunction((n) => document.querySelectorAll('[data-agent] .err').length > n && /cut off/.test([...document.querySelectorAll('[data-agent] .err')].at(-1).textContent), errs2, { timeout: 10000 }).then(() => true, () => false);
    const from = seen.length;
    const texts = await page.locator('[data-agent] .t').count();
    await page.locator('[data-agent] textarea').fill('set the tempo after the cut');
    await page.locator('[data-agent] textarea').press('Enter');
    const after = await page.waitForFunction((n) => document.querySelectorAll('[data-agent] .t').length > n && /done at \d+ bpm/.test([...document.querySelectorAll('[data-agent] .t')].at(-1).textContent), texts, { timeout: 15000 }).then(() => true, () => false);
    const sent = seen[from]?.body.messages ?? [];
    const answered = new Set(sent.filter((m) => m.role === 'tool').map((m) => m.tool_call_id));
    const dangling = sent.flatMap((m) => m.tool_calls ?? []).filter((c) => !answered.has(c.id));
    check('a reply cut off mid tool call leaves no unanswered call behind', cutShown && after && dangling.length === 0, `${dangling.length} unanswered`);

    // OpenRouter requests that reported usage: 2 (first turn) + 1 (cut) + 2 (after) = 5 × 2000 in, 40 out, $0.005.
    const all = await page.locator('[data-usage-all]').textContent();
    check('conversation total sums every turn', /ALL ↑10k ↓200 · \$0\.025/.test(all ?? ''), all ?? '');
  }
  const openModel = () => page.locator('[data-agent] details.set summary', { hasText: 'MODEL' }).evaluate((el) => { el.parentElement.open = true; });
  await openModel();
  await page.locator('[data-provider]').selectOption('openai');
  await openModel();
  await page.locator('[data-agent] button[title="Fetch this provider\'s models"]').click();
  await page.waitForFunction(() => document.querySelectorAll('#wubl-models option').length === 2, null, { timeout: 5000 })
    .then(() => check('model list fetched from the provider', true), () => check('model list fetched from the provider', false));
  if (shots) {
    await openModel();
    await page.locator('[data-provider]').selectOption('openrouter');
    await openModel();
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(root, 'docs/screenshots/agent-providers.png') });
  }

  // ---- WebMCP, against a stub model context (installed before the studio loads).
  const wpage = await context.newPage();
  wpage.on('pageerror', (e) => errors.push(String(e)));
  await wpage.addInitScript(() => {
    const tools = new Map();
    window.__mc = { tools, aborted: 0 };
    document.modelContext = {
      registerTool(tool, opts) {
        tools.set(tool.name, tool);
        opts?.signal?.addEventListener('abort', () => { tools.delete(tool.name); window.__mc.aborted++; });
        return Promise.resolve();
      },
    };
  });
  await wpage.goto('http://127.0.0.1:4317/?starter');
  await wpage.mouse.click(700, 450);
  await wpage.waitForFunction(() => window.__wubl?.devices.length >= 7, null, { timeout: 20000 });
  await wpage.evaluate(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  await wpage.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
  await wpage.locator('[data-webmcp-on]').click();
  await wpage.waitForFunction(() => window.__mc.tools.size > 0);
  const reg = await wpage.evaluate(() => [...window.__mc.tools.values()].map((t) => ({ name: t.name, ro: t.annotations?.readOnlyHint, cq: t.annotations?.consequentialHint, schema: t.inputSchema?.type })));
  check('WebMCP: every tool registered', reg.length === requests[0].body.tools.length && reg.every((t) => t.name.startsWith('wubl_') && t.schema === 'object'), `${reg.length}`);
  check('WebMCP: hints', reg.find((t) => t.name === 'wubl_get_session')?.ro === true && reg.find((t) => t.name === 'wubl_create_module')?.cq === true && reg.find((t) => t.name === 'wubl_set_param')?.cq === false);
  const session = JSON.parse(await wpage.evaluate(() => window.__mc.tools.get('wubl_get_session').execute({})));
  check('WebMCP: get_session runs', session.tracks?.length === 8 && typeof session.bpm === 'number', `${session.bpm} bpm`);
  const tempo = JSON.parse(await wpage.evaluate(() => window.__mc.tools.get('wubl_transport').execute({ action: 'tempo', bpm: 97 })));
  check('WebMCP: transport sets the tempo', tempo.bpm === 97 && (await wpage.evaluate(() => window.__wubl.project.bpm)) === 97);
  const bad = JSON.parse(await wpage.evaluate(() => window.__mc.tools.get('wubl_set_track').execute({ track: 99 })));
  check('WebMCP: bad input comes back as an error', /track must be/.test(bad.error ?? ''), bad.error);
  const made = JSON.parse(await wpage.evaluate((code) => window.__mc.tools.get('wubl_create_module').execute({ name: 'SOFTSAW', code, track: 3 }), EXAMPLE_MODULE));
  check('WebMCP: create_module places a module', made.ok === true && made.track === 3, JSON.stringify(made).slice(0, 80));
  // Every other tool, once.
  const run = async (name, input) => JSON.parse(await wpage.evaluate(([n, i]) => window.__mc.tools.get(`wubl_${n}`).execute(i), [name, input]));
  const mods = await run('list_modules', {});
  check('list_modules', mods.modules?.some((m) => m.module === 'fx-delay' && m.role === 'effect') && mods.modules.some((m) => m.source === 'written'));
  const t1 = await wpage.evaluate(() => window.__wubl.project.tracks[0].effects.length);
  const added = await run('add_module', { track: 1, module: 'fx-delay' });
  check('add_module places an effect and it streams', added.ok === true && added.chain === t1 + 1 && added.status === 'streaming', JSON.stringify(added));
  const desc = await run('describe_module', { track: 1, chain: added.chain });
  const p0 = desc.params?.[0];
  check('describe_module', desc.role === 'effect' && desc.params.length > 0 && desc.pages.length > 0, `${desc.params?.length} params`);
  const want = p0.options ? 0 : Math.round(((p0.min + p0.max) / 2) * 100) / 100;
  const set = await run('set_param', { track: 1, chain: added.chain, param: p0.id, value: want });
  check('set_param', set.ok === true && Math.abs(set.value - want) < 1e-6, `${p0.id} = ${set.value}`);
  const third = await run('add_module', { track: 1, module: 'fx-reverb' });
  const fourth = t1 + 1 < 2 ? await run('add_module', { track: 1, module: 'fx-filter' }) : third;
  check('add_module refuses a third effect', /already has (two|\d+) effects/.test(fourth.error ?? ''), fourth.error);
  const rc = await run('read_clip', { track: 1, slot: 1 });
  check('read_clip', Array.isArray(rc.notes) && rc.notes.length > 0 && typeof rc.notes[0].start === 'number', `${rc.notes?.length} notes`);
  const fxBefore = await wpage.evaluate(() => window.__wubl.project.tracks[0].effects.length);
  const removed = await run('remove_module', { track: 1, chain: added.chain });
  check('remove_module', removed.ok === true && (await wpage.evaluate(() => window.__wubl.project.tracks[0].effects.length)) === fxBefore - 1);
  const loaded = await run('load_module', { html: '<!doctype html><html><body><script>/* not a module */</script></body></html>', title: 'NOPE' });
  check('load_module refuses HTML that is not a module', loaded.ok === false && loaded.verdict === 'not a wubl module', loaded.reason);
  await wpage.waitForTimeout(300);
  if (shots) await wpage.screenshot({ path: join(root, 'docs/screenshots/agent-webmcp.png') });
  await wpage.locator('[data-agent] .seg button', { hasText: 'OFF' }).first().click();
  await wpage.waitForFunction(() => window.__mc.tools.size === 0, null, { timeout: 3000 })
    .then(() => check('WebMCP: turning it off withdraws every tool', true), () => check('WebMCP: turning it off withdraws every tool', false));

  // ---- Desktop: the local MCP endpoint, driven by a plain MCP client over HTTP.
  const { mcpEndpoint } = createRequire(import.meta.url)('../../apps/desktop/mcp.cjs');
  const profile = mkdtempSync(join(tmpdir(), 'wubl-mcp-'));
  const dpage = await context.newPage();
  dpage.on('pageerror', (e) => errors.push(String(e)));
  const ep = mcpEndpoint({ profile, call: (name, input) => dpage.evaluate(([n, i]) => window.__agentServe(n, i), [name, input]) });
  let where = null;
  await dpage.exposeFunction('__mcpSwitch', async (on, tools) => { if (!on) { ep.stop(); return null; } where = await ep.start(tools); return where; });
  await dpage.addInitScript(() => { window.wublAgent = { mcp: (on, tools) => window.__mcpSwitch(on, tools), serve(run) { window.__agentServe = run; } }; });
  await dpage.goto('http://127.0.0.1:4317/?starter');
  await dpage.mouse.click(700, 450);
  await dpage.waitForFunction(() => window.__wubl?.devices.length >= 7, null, { timeout: 20000 });
  await dpage.evaluate(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  const webmcpShown = await dpage.locator('[data-webmcp-on]').count();
  await dpage.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
  await dpage.locator('[data-mcp-on]').click();
  await dpage.waitForFunction(() => document.querySelector('[data-agent] code')?.textContent?.includes('/mcp'));
  check('desktop: no WebMCP switch, MCP endpoint instead', webmcpShown === 0 && !!where);
  const rpc = async (id, method, params) => (await (await fetch(where.url, { method: 'POST', headers: { Authorization: `Bearer ${where.token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) })).json());
  const init = await rpc(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
  const listed2 = await rpc(2, 'tools/list', {});
  check('desktop MCP: initialize and tools/list', init.result?.serverInfo?.name === 'wubl' && listed2.result?.tools?.length === requests[0].body.tools.length, `${listed2.result?.tools?.length} tools`);
  const call = async (id, name, args) => { const r = await rpc(id, 'tools/call', { name, arguments: args }); return { err: r.result?.isError, out: JSON.parse(r.result?.content?.[0]?.text ?? '{}') }; };
  const clip = await call(3, 'write_clip', { track: 5, slot: 2, bars: 2, notes: [{ start: 0, length: 1, pitch: 48 }, { start: 4, length: 2, pitch: 55, velocity: 0.5 }] });
  check('desktop MCP: write_clip', !clip.err && clip.out.notes === 2 && (await dpage.evaluate(() => window.__wubl.project.tracks[4].slots[1]?.notes.length)) === 2);
  const mod = await call(4, 'create_module', { name: 'SOFTSAW', code: EXAMPLE_MODULE, track: 5 });
  check('desktop MCP: create_module through the same quarantine', !mod.err && mod.out.ok === true && mod.out.track === 5, `peak ${mod.out.peak}`);
  const wrong = await call(5, 'set_param', { track: 5, chain: 0, param: 'nope', value: 1 });
  check('desktop MCP: tool errors come back as isError', wrong.err === true && /no param "nope"/.test(wrong.out.error ?? ''));
  await dpage.waitForTimeout(300);
  if (shots) await dpage.screenshot({ path: join(root, 'docs/screenshots/agent-desktop-mcp.png') });
  await dpage.locator('[data-agent] .seg button', { hasText: 'OFF' }).first().click();
  await dpage.waitForFunction(() => !document.querySelector('[data-agent] code'));
  const after = await fetch(where.url, { method: 'POST', body: '{}' }).then(() => 'open', () => 'closed');
  check('desktop MCP: turning it off closes the port', after === 'closed');
  rmSync(profile, { recursive: true, force: true });

  const real = errors.filter((e) => !/favicon|ERR_|Failed to load resource/.test(e));
  check('no page errors', real.length === 0, real.slice(0, 3).join(' | '));
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} FAILED` : '\nall agent checks passed');
process.exit(failures ? 1 : 0);
