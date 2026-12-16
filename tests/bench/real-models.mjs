// Real-model benchmark for the studio's own agent (issue #49): compose → render_preview → refine tasks run by real
// models through the built studio, headless. Never opens a visible window.
//
//   node tests/bench/real-models.mjs            (pnpm bench:models)
//
// Needs at least one provider key (ANTHROPIC_API_KEY, OPENROUTER_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, XAI_API_KEY,
// GROQ_API_KEY, MISTRAL_API_KEY, DEEPSEEK_API_KEY), or OLLAMA_BASE_URL for a local Ollama server
// (e.g. OLLAMA_BASE_URL=http://127.0.0.1:11434 BENCH_MODELS=ollama:qwen2.5-coder:7b; no key, cost 0). Without one it prints why it skipped, writes a report saying no
// run happened, launches no browser and exits 0. BENCH_STUB=1 runs the same plumbing against a local stub: a
// self-test, labelled as such, never a measurement. See docs/real-models.md.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BENCH_PROVIDERS, parseEnv, redact, skipMessage, STUB_BASE } from './lib/env.mjs';
import { promptsFor, TASK_IDS, taskById, VARIANT_IDS, VARIANTS } from './lib/tasks.mjs';
import { parseReply, requestMedia, staleAfterRender, sumUsage, variantHonoured } from './lib/usage.mjs';
import { costOf, DEFAULT_PRICES, mergePrices, priceFor, uncachedCostOf } from './lib/cost.mjs';
import { scoreRun } from './lib/score.mjs';
import { buildReport, renderMarkdown, STUB_LABEL } from './lib/report.mjs';
import { stubReply, stubScript } from './lib/stub.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const startedAt = new Date().toISOString();
const stamp = startedAt.replace(/[:.]/g, '-');

let cfg;
try {
  cfg = parseEnv(process.env, { tasks: TASK_IDS, variants: VARIANT_IDS });
} catch (e) {
  console.error(`bench: ${e.message}`);
  process.exit(1);
}
const outDir = resolve(root, cfg.outDir);

function write(report) {
  mkdirSync(outDir, { recursive: true });
  const base = join(outDir, `${report.stub ? 'stub-' : ''}${stamp}`);
  writeFileSync(`${base}.json`, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(`${base}.md`, renderMarkdown(report));
  console.log(`report: ${base}.json\n        ${base}.md`);
}

// ---------------------------------------------------------------- nothing to run: say so, write it down, stop
if (!cfg.targets.length) {
  const msg = skipMessage(cfg);
  console.log(msg);
  write(buildReport({ startedAt, finishedAt: new Date().toISOString(), skipped: msg, tasks: cfg.tasks, variants: cfg.variants, repeats: cfg.repeats }));
  process.exit(0);
}

let prices = DEFAULT_PRICES;
if (cfg.pricesFile) prices = mergePrices(prices, JSON.parse(readFileSync(resolve(root, cfg.pricesFile), 'utf8')));
const keys = cfg.targets.map((t) => t.key).filter(Boolean);
// A local model costs nothing per token: priced at zero, so its cost column reads $0 rather than "unpriced".
const LOCAL_PRICE = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
if (cfg.stub) console.log(STUB_LABEL);
if (!existsSync(join(root, 'apps/studio/dist/index.html'))) {
  console.error('bench: apps/studio/dist is not built. Run: node scripts/build-devices.mjs && pnpm --filter @wubl/studio build');
  process.exit(1);
}

const PORT = cfg.port;
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-expose-headers': '*' };
const MODEL_PATH = /(\/messages|\/chat\/completions)$/;

const runs = [];
let browser;
try {
  for (let i = 0; i < 300; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const { chromium } = await import('playwright');
  browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  let order = 0;
  for (const target of cfg.targets) {
    for (const taskId of cfg.tasks) {
      for (const variant of cfg.variants) {
        for (let repeat = 1; repeat <= cfg.repeats; repeat++) {
          order++;
          const label = `#${order} ${target.provider}:${target.model} ${taskId} ${variant}${cfg.repeats > 1 ? ` r${repeat}` : ''}`;
          console.log(`run   ${label}`);
          const r = await runOne(browser, target, taskById(taskId), variant, { order, repeat });
          runs.push(r);
          console.log(`done  ${label}: ${r.ok ? 'ok' : `FAILED (${r.error})`} · score ${r.score?.score ?? '–'} · ↑${r.tokens.input} (${r.tokens.cacheRead} cached) ↓${r.tokens.output} · ${r.toolCalls} calls · ${(r.ms / 1000).toFixed(1)} s · ${r.cost.usd === null ? 'unpriced' : `$${r.cost.usd}`}`);
        }
      }
    }
  }
} catch (e) {
  console.error(`bench: ${redact(e?.stack ?? e, keys)}`);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  server.kill();
}

const notes = [
  'Variants are an instruction to the model about render_preview\'s attach argument; "variant followed" says whether every render_preview call matched it.',
  ...(cfg.targets.some((t) => t.local) ? ['Local (Ollama) runs cost nothing per token and are priced at $0; tokens are as the server reported them in usage.'] : []),
  'Claude takes no audio: on the audio variant the studio sends a text note instead ("audio withheld"), so Claude audio runs are not an audio measurement.',
];
write(buildReport({ startedAt, finishedAt: new Date().toISOString(), stub: cfg.stub, targets: cfg.targets, tasks: cfg.tasks, variants: cfg.variants, repeats: cfg.repeats, runs, prices, notes }));

/** The start of the model's visible reply text (what it said instead of, or besides, calling tools). */
function replyText(api, j) {
  const t = api === 'anthropic' ? (j?.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join(' ') : j?.choices?.[0]?.message?.content ?? '';
  return redact(String(t ?? ''), keys).slice(0, 400);
}

// ---------------------------------------------------------------- one run: a fresh studio, two turns, a score
async function runOne(browser, target, task, variant, { order, repeat }) {
  const api = target.api;
  const origin = new URL(target.baseURL || BENCH_PROVIDERS.find((p) => p.id === target.provider).baseURL).origin;
  const requests = [];
  const providerErrors = [];
  const media = { images: 0, audio: 0, audioWithheld: 0, imagesWithheld: 0, rejected: 0 };
  const stubQueue = [];
  const stubState = {};
  const run = {
    order, repeat, task: task.id, variant, provider: target.provider, model: target.model, stub: cfg.stub,
    ok: false, error: null, ms: 0, turns: [], requests: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, unknown: 0 },
    toolCalls: 0, renders: 0, variantHonoured: false, media, providerErrors, cost: { usd: null, source: 'unpriced' }, uncachedUsd: null, score: null,
  };
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    await context.route(`${origin}/**`, async (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      const isModel = req.method() === 'POST' && MODEL_PATH.test(new URL(req.url()).pathname);
      let body = null;
      try { body = JSON.parse(req.postData() ?? 'null'); } catch { body = null; }
      // Media counts as delivered only when the provider accepted the request; a refused one is counted apart.
      const m = isModel && body ? requestMedia(api, body) : null;
      const settle = (ok) => {
        if (!m) return;
        if (ok) { media.images += m.images; media.audio += m.audio; media.audioWithheld += m.audioWithheld; media.imagesWithheld += m.imagesWithheld; } else media.rejected += m.images + m.audio;
      };
      const t0 = Date.now();
      if (cfg.stub) {
        if (!isModel) return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ data: [{ id: target.model }] }) });
        const reply = stubReply(api, body, stubQueue, stubState);
        settle(true);
        requests.push({ ...parseReply(api, reply), ms: Date.now() - t0, status: 200 });
        return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json', 'request-id': 'req_stub' }, body: JSON.stringify(reply) });
      }
      let resp;
      try { resp = await route.fetch({ timeout: cfg.turnTimeoutMs }); } catch (e) {
        settle(false);
        if (isModel) providerErrors.push({ status: 0, message: redact(String(e?.message ?? e), keys).slice(0, 300) });
        return route.abort('failed');
      }
      const text = await resp.text();
      settle(resp.ok());
      if (isModel) {
        if (resp.ok()) {
          let j = null;
          try { j = JSON.parse(text); } catch { /* not JSON */ }
          requests.push({ ...(j ? parseReply(api, j) : { usage: null, calls: [], stop: null, model: null }), text: replyText(api, j), ms: Date.now() - t0, status: resp.status() });
        } else providerErrors.push({ status: resp.status(), message: redact(text, keys).slice(0, 300) });
      }
      const headers = { ...resp.headers(), ...CORS };
      delete headers['content-encoding']; delete headers['content-length'];
      return route.fulfill({ status: resp.status(), headers, body: text });
    });

    // A fresh studio with one connection: the provider, the model and the key (plain, as the e2e suites seed it).
    await page.goto(`http://127.0.0.1:${PORT}/?starter`);
    await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-modules'); localStorage.clear(); });
    await page.evaluate((c) => localStorage.setItem('wubl.connections', JSON.stringify({ list: [c], def: c.id })), {
      id: 'bench', name: `bench ${target.provider}`, provider: target.provider, model: target.model, baseURL: target.baseURL, effort: cfg.effort, color: '#FF6B1A', ...(target.key ? { secret: { plain: target.key } } : {}),
    });
    await page.reload();
    await page.mouse.click(700, 450);
    const streaming = () => page.waitForFunction(() => window.__wubl?.devices.length >= 4 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 60000 });
    await streaming();
    // Every clip removed, instruments and mix kept: the task writes scene 1 from nothing.
    await page.evaluate(() => { const s = window.__wubl, p = s.project; s.replaceProject({ ...p, tracks: p.tracks.map((t) => ({ ...t, slots: t.slots.map(() => null) })) }); });
    await streaming();
    await page.evaluate(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
    await page.locator('[data-vault-setup], [data-agent] textarea').first().waitFor({ timeout: 20000 });
    if (await page.locator('[data-vault-setup]').isVisible()) {
      await page.locator('[data-pass1]').fill('bench passphrase, not a secret');
      await page.locator('[data-pass2]').fill('bench passphrase, not a secret');
      await page.locator('[data-encrypt]').click();
    }
    const box = page.locator('[data-agent] textarea');
    await box.waitFor({ timeout: 15000 });

    const script = cfg.stub ? stubScript(task.id, VARIANTS[variant].attach) : null;
    const snapshot = (track) => page.evaluate((t) => {
      const s = window.__wubl, clip = s.project.tracks[t - 1]?.slots[0], e = s.ears;
      return {
        notes: clip ? clip.notes.map((n) => ({ tick: n.tick, dur: n.dur, pitch: n.pitch, vel: n.vel })) : null,
        ears: e ? { lufs: e.loudness.integrated_lufs, truePeak: e.loudness.true_peak_dbtp, centroid: e.spectrum.centroid_hz, bands: { ...e.spectrum.bands }, perBarLufs: e.perBar.map((b) => b.lufs) } : null,
      };
    }, track);
    const say = async (text, turn) => {
      if (script) stubQueue.push(...script[turn]);
      const sent = requests.length + providerErrors.length;
      const errsBefore = await page.locator('[data-agent] .err').count();
      const t0 = Date.now();
      await box.fill(text);
      await box.press('Enter');
      // Started: the busy badge shows, or a request already went out.
      await page.waitForFunction(() => !!document.querySelector('[data-agent] [data-busy]'), null, { timeout: 30000 }).catch(() => {});
      if (requests.length + providerErrors.length === sent && !(await page.locator('[data-agent] [data-busy]').count())) throw new Error('the message was not sent');
      await page.waitForFunction(() => !document.querySelector('[data-agent] [data-busy]'), null, { timeout: cfg.turnTimeoutMs, polling: 500 });
      const errs = (await page.locator('[data-agent] .err').allTextContents()).slice(errsBefore);
      const calls = requests.slice(sent).flatMap((r) => r.calls);
      return { ms: Date.now() - t0, calls, error: errs.length ? redact(errs.join(' / '), keys) : null };
    };

    const [composePrompt, refinePrompt] = promptsFor(task, variant);
    const t1 = await say(composePrompt, 0);
    const compose = await snapshot(task.track);
    if (!t1.calls.some((c) => c.name === 'render_preview')) compose.ears = null;
    const t2 = t1.error ? null : await say(refinePrompt, 1);
    const refine = t2 ? await snapshot(task.track) : { notes: null, ears: null };
    if (t2 && !t2.calls.some((c) => c.name === 'render_preview')) refine.ears = null;
    // BENCH_SCREENSHOTS=1: the studio as the run left it (AGENT panel open), one PNG per run beside the report.
    if (process.env.BENCH_SCREENSHOTS === '1') {
      mkdirSync(outDir, { recursive: true });
      run.screenshot = join(outDir, `${stamp}-${order}-${task.id}-${variant}.png`);
      await page.screenshot({ path: run.screenshot });
    }
    run.turns = [t1, t2].filter(Boolean).map((t, i) => ({ turn: i ? 'refine' : 'compose', ms: t.ms, toolCalls: t.calls.length, tools: t.calls.map((c) => c.name), error: t.error }));
    run.ms = run.turns.reduce((n, t) => n + t.ms, 0);
    const calls = [...t1.calls, ...(t2?.calls ?? [])];
    run.toolCalls = calls.length;
    run.renders = calls.filter((c) => c.name === 'render_preview').length;
    run.variantHonoured = variantHonoured(calls, VARIANTS[variant].attach);
    run.score = scoreRun(task, { compose, refine, staleRefine: t2 ? staleAfterRender(t2.calls) : true });
    run.error = t1.error ?? t2?.error ?? null;
    run.ok = !run.error;
  } catch (e) {
    run.error = redact(e?.message ?? String(e), keys).slice(0, 300);
  } finally {
    await context.close().catch(() => {});
  }
  const totals = sumUsage(requests);
  run.requests = totals.requests;
  run.tokens = { input: totals.input, output: totals.output, cacheRead: totals.cacheRead, cacheWrite: totals.cacheWrite, reasoning: totals.reasoning, unknown: totals.unknown };
  const price = target.local ? LOCAL_PRICE : priceFor(prices, target.provider, target.model);
  run.cost = costOf(totals, price);
  run.uncachedUsd = uncachedCostOf(totals, price);
  run.perRequest = requests.map((r) => ({ usage: r.usage, model: r.model, ms: r.ms, calls: r.calls.map((c) => c.name), stop: r.stop, text: r.text ?? '' }));
  // What actually answered: openrouter/auto routes elsewhere, and Claude requests may be served by a fallback model.
  run.servedModels = [...new Set(requests.map((r) => r.model).filter(Boolean))];
  return run;
}
