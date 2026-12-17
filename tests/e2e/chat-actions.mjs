// Headless check of in-chat actions, with the first one: an agent's paid sound request is approved in the chat.
// The agent (a stubbed model) commissions a sound from a paid provider (ElevenLabs, with a dummy key; its API is
// stubbed too, so nothing leaves the machine). The card shows in the chat; nothing is sent until APPROVE; the card
// follows the commission to READY; "Auto approve sample commissions" lets the next one go ahead and still shows it;
// CANCEL sends nothing; SHOW IN SAMPLES opens the commission, whose prompt is folded away; the cards survive a reload;
// and the model never sees any of it. Chromium, at the full and the smallest viewport. Never opens a window.
//
//   node tests/e2e/chat-actions.mjs                 (expects apps/studio/dist to be built)
//   WUBL_SHOTS=1 node tests/e2e/chat-actions.mjs    also writes docs/chat-actions/*.png
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.WUBL_SHOTS === '1';
const shotDir = join(root, 'docs/chat-actions');
if (shots) mkdirSync(shotDir, { recursive: true });
const PORT = process.env.WUBL_PORT ?? '4317';
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const FAKE_KEY = 'sk-FAKE-e2e-key-not-real';

/** A short 48 kHz 16-bit mono WAV: a decaying 622 Hz tone (D#5), what the stubbed provider "makes". */
function wav(seconds = 0.4) {
  const sr = 48000, n = Math.round(sr * seconds), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 622 * i) / sr) * Math.exp(-i / (sr * 0.12)) * 20000), 44 + i * 2);
  return b;
}

const SOUNDS = [
  { name: 'porcelain chime', description: 'a small porcelain cup struck with a wooden spoon, dry, close, a short natural ring' },
  { name: 'tape stop riser', description: 'a short reversed felt-piano swell that ends in a soft tape stop' },
  { name: 'glass tick', description: 'a single tick on a wine glass rim, very short and bright' },
];
/** The model: each prompt asks for one sound (prompt n → SOUNDS[n-1]); after the tool result it answers in a line. */
const bodies = [];
function reply(body) {
  bodies.push(JSON.stringify(body));
  const prompts = body.messages.filter((m) => m.role === 'user' && (typeof m.content === 'string' || m.content.some((c) => c.type === 'text'))).length;
  const last = body.messages.at(-1);
  const answered = Array.isArray(last.content) && last.content.some((c) => c.type === 'tool_result');
  const base = { id: `m${bodies.length}`, type: 'message', role: 'assistant', model: body.model, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } };
  if (answered) return { ...base, content: [{ type: 'text', text: `I asked ElevenLabs for the ${SOUNDS[prompts - 1].name}.` }], stop_reason: 'end_turn' };
  const s = SOUNDS[prompts - 1];
  return { ...base, content: [{ type: 'tool_use', id: `tu${bodies.length}`, name: 'sound', input: { action: 'commission', provider: 'elevenlabs', type: 'one-shot', candidates: 1, duration_seconds: 1, ...s } }], stop_reason: 'tool_use' };
}

let page;
const ev = (fn, arg) => page.evaluate(fn, arg);
const finished = () => page.waitForFunction(() => !document.querySelector('[data-working]') && document.querySelector('[data-agent] .go:not(.stop)'), null, { timeout: 60000 });
async function turn(text) {
  const box = page.locator('[data-agent] textarea');
  await box.fill(text);
  await box.press('Enter');
  await page.locator('[data-working]').waitFor({ timeout: 5000 }).catch(() => {});
  await finished();
}
const card = (i) => page.locator('[data-chat-action="sound.approval"]').nth(i);
const stateOf = (i) => card(i).getAttribute('data-action-state');
const right = (view) => ev((v) => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: v } })), view);

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  for (const [w, h] of [[1440, 900], [1180, 600]]) {
    const at = `${w}×${h}`;
    const big = w === 1440;
    const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
    page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    bodies.length = 0;
    await page.route('https://stub.wubl.test/**', async (route) => {
      const req = route.request();
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' };
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      await new Promise((r) => setTimeout(r, 100));
      await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(reply(JSON.parse(req.postData()))) });
    });
    const sent = [];
    await page.route('https://api.elevenlabs.io/**', async (route) => {
      const req = route.request();
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' };
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      sent.push(JSON.parse(req.postData() ?? '{}').text ?? '');
      await new Promise((r) => setTimeout(r, 300));
      await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'audio/wav' }, body: wav() });
    });
    await page.goto(`http://127.0.0.1:${PORT}/?starter`);
    await ev(() => {
      indexedDB.deleteDatabase('wubl'); indexedDB.deleteDatabase('wubl-agent'); localStorage.clear();
      localStorage.setItem('wubl.connections', JSON.stringify({ list: [{ id: 'c1', name: 'claude', provider: 'anthropic', model: 'claude-opus-5-5', baseURL: 'https://stub.wubl.test', effort: 'medium', color: '#FF8A3D', secret: { plain: 'sk-ant-test' } }], def: 'c1' }));
      localStorage.setItem('wubl.vault.skip', '1');
    });
    await page.reload();
    await page.mouse.click(w / 2, h / 2);
    await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl?.sound, null, { timeout: 30000 });
    await ev(async (k) => { const s = window.__wubl.sound; await s.saveProvider({ id: 'elevenlabs', kind: 'elevenlabs', name: 'ElevenLabs', base: '', model: '' }, k); s.setSettings({ allow_remote: true, enabled: { ...s.settings.enabled, elevenlabs: true } }); }, FAKE_KEY);
    await right('agent');
    await page.locator('[data-agent] textarea').waitFor();

    // 1. The agent's paid request shows as a card in the chat, right after its call; nothing is sent yet.
    await turn('Make me a porcelain chime for the intro');
    await card(0).waitFor({ timeout: 10000 });
    const kinds = await ev(() => [...document.querySelectorAll('[data-agent] .log > *')].map((e) => (e.matches('[data-chat-action]') ? 'action' : e.matches('details.tool') ? 'tool' : e.matches('.u') ? 'user' : e.matches('.t') ? 'text' : '')).filter(Boolean));
    check(`${at} the card follows the call that made it`, JSON.stringify(kinds) === JSON.stringify(['user', 'tool', 'action', 'text']), JSON.stringify(kinds));
    const txt = await card(0).textContent();
    check(`${at} the card is open and says what, where, how much and why`, (await stateOf(0)) === 'open' && /SAMPLE COMMISSION/.test(txt) && /porcelain chime/.test(txt) && /elevenlabs/.test(txt) && /≈ \d+ credits/.test(txt) && /costs about/.test(txt), txt.slice(0, 200));
    check(`${at} the card has APPROVE, CANCEL and the auto approve box`, (await card(0).locator('[data-action-button="approve"]').count()) === 1 && (await card(0).locator('[data-action-button="cancel"]').count()) === 1 && /Auto approve sample commissions/.test(txt));
    check(`${at} the prompt is folded away until asked for`, !(await card(0).locator('details').evaluate((d) => d.open)));
    check(`${at} nothing was sent before approval`, sent.length === 0, `${sent.length} requests`);
    if (shots && big) {
      await card(0).locator('details summary').click();
      await page.locator('[data-agent]').screenshot({ path: join(shotDir, 'card.png') });
      await card(0).locator('details summary').click();
    }

    // 2. APPROVE in the chat: the request goes out once, and the card follows it to READY.
    await card(0).locator('[data-action-button="approve"]').click();
    await page.waitForFunction(() => /READY/.test(document.querySelector('[data-chat-action] [data-action-outcome]')?.textContent ?? ''), null, { timeout: 20000 });
    check(`${at} APPROVE sends the request once, and the card settles as APPROVED · READY`, sent.length === 1 && /porcelain/.test(sent[0]) && (await stateOf(0)) === 'settled' && /^APPROVED · READY · 1 candidate$/.test(await card(0).locator('[data-action-outcome]').textContent()), `${sent.length} · ${await card(0).locator('[data-action-outcome]').textContent()}`);
    const job0 = await card(0).getAttribute('data-action-ref');
    check(`${at} SAMPLES sees the same decision`, (await ev((j) => window.__wubl.sound.jobs.get(j)?.approval?.approved?.by, job0)) === 'you');
    if (shots && big) await page.locator('[data-agent]').screenshot({ path: join(shotDir, 'approved.png') });

    // 3. Ticking the box turns on auto approve: the next request goes straight out, and still shows (settled).
    // Approved by hand, the card keeps the box behind MORE.
    await card(0).locator('[data-action-more]').click();
    await card(0).locator('[data-action-option="auto"]').check();
    await card(0).locator('[data-action-more]').click();
    check(`${at} the box is the auto approve setting`, (await ev(() => window.__wubl.sound.settings.auto_approve)) === true);
    await turn('And a tape stop riser into the drop');
    await card(1).waitFor({ timeout: 10000 });
    await page.waitForFunction(() => /READY/.test(document.querySelectorAll('[data-chat-action] [data-action-outcome]')[1]?.textContent ?? ''), null, { timeout: 20000 });
    check(`${at} with auto approve on, the next request needs no click and says AUTO-APPROVED`, sent.length === 2 && (await stateOf(1)) === 'settled' && /^AUTO-APPROVED · READY/.test(await card(1).locator('[data-action-outcome]').textContent()), `${sent.length} · ${await card(1).locator('[data-action-outcome]').textContent()}`);
    check(`${at} the auto-approved card shows the box, ticked (the one approved by hand doesn't repeat it)`, (await card(1).locator('[data-action-option="auto"]:checked').count()) === 1 && (await card(0).locator('[data-action-option="auto"]').count()) === 0);
    if (shots && big) {
      await card(0).locator('[data-action-more]').click();
      await page.locator('[data-agent]').screenshot({ path: join(shotDir, 'more.png') });
      await card(0).locator('[data-action-more]').click();
    }
    if (shots && big) await page.locator('[data-agent]').screenshot({ path: join(shotDir, 'auto.png') });

    // 4. Unticked again, the next one waits; CANCEL sends nothing.
    await card(1).locator('[data-action-option="auto"]').uncheck();
    await turn('One glass tick for the hats');
    await card(2).waitFor({ timeout: 10000 });
    check(`${at} unticked, the next request waits again`, (await stateOf(2)) === 'open' && (await ev(() => window.__wubl.sound.settings.auto_approve)) === false);
    await card(2).locator('[data-action-button="cancel"]').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-chat-action]')[2]?.getAttribute('data-action-state') === 'settled', null, { timeout: 5000 });
    check(`${at} CANCEL settles the card as CANCELLED and sends nothing`, sent.length === 2 && (await card(2).locator('[data-action-outcome]').textContent()) === 'CANCELLED');

    // 5. The model never saw a card, an action type or the box.
    check(`${at} nothing of the cards reaches the model`, bodies.length >= 6 && bodies.every((b) => !/sound\.approval|SAMPLE COMMISSION|Auto approve sample/.test(b)), `${bodies.length} requests`);

    // 6. The cards are part of the saved conversation: after a reload they come back, settled.
    await page.waitForTimeout(700);
    await page.reload();
    await page.mouse.click(w / 2, h / 2);
    await page.waitForFunction(() => window.__wubl?.sound, null, { timeout: 30000 });
    await right('agent');
    // A reload starts a new conversation; the saved one is in the list.
    await page.locator('[data-conv-list]').click();
    await page.locator('[data-scope-all]').click();
    await page.locator('[data-conv]').first().click();
    await card(2).waitFor({ timeout: 10000 }).catch(() => {});
    const after = await page.locator('[data-chat-action]').evaluateAll((l) => l.map((e) => `${e.getAttribute('data-action-state')}:${e.querySelector('[data-action-outcome]')?.textContent ?? ''}`));
    check(`${at} after a reload the cards come back with their outcomes`, after.length === 3 && after.every((x) => x.startsWith('settled:')) && /CANCELLED/.test(after[2]), JSON.stringify(after));

    // 7. SHOW IN SAMPLES opens COMMISSIONS at that commission; there the prompt is folded too.
    await card(0).locator('[data-action-more]').click();
    await card(0).locator('[data-action-reveal]').click();
    await page.locator(`[data-sound-job="${job0}"]`).waitFor({ timeout: 5000 });
    const folded = await page.locator(`[data-sound-job="${job0}"] [data-sound-prompt]`).evaluate((d) => !d.open).catch(() => null);
    check(`${at} SHOW IN SAMPLES opens COMMISSIONS at the commission, prompt folded`, (await ev(() => window.__wubl.rightView)) === 'samples' && folded === true, `view ${await ev(() => window.__wubl.rightView)} folded ${folded}`);
    if (shots && big) {
      // A waiting one, to show the smaller approval block there.
      await ev(() => window.__wubl.sound.commission({ type: 'one-shot', name: 'felt thump', description: 'a felt mallet on a kick drum skin', candidates: 1, duration_seconds: 1 }, { actor: 'agent', provider: 'elevenlabs' }));
      await page.locator('[data-sound-approval]').first().waitFor({ timeout: 5000 });
      await page.waitForTimeout(300);
      await page.locator('[data-sound-commissions]').screenshot({ path: join(shotDir, 'samples.png') });
    }
    check(`${at} no page errors`, errors.length === 0, errors.join(' | ').slice(0, 300));
    await context.close();
  }
  await browser.close();
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
