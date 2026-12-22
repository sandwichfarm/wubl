// Headless check of the agent chat's reading and copying: replies render as markdown without ever running or
// loading what the model wrote, a reply copies in one click, a selection copies with ⌘C/Ctrl+C and from the
// right-click menu (and pastes back into the composer), and a long conversation can be walked prompt by prompt.
// Chromium and Firefox, at the full and the smallest viewport. The model is stubbed. Never opens a window.
//
//   node tests/e2e/chat-ux.mjs                 (expects apps/studio/dist to be built)
//   WUBL_SHOTS=1 node tests/e2e/chat-ux.mjs    also writes docs/chat-ux/*.png
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env.WUBL_SHOTS === '1';
const shotDir = join(root, 'docs/chat-ux');
if (shots) mkdirSync(shotDir, { recursive: true });
const PORT = process.env.WUBL_PORT ?? '4317';
const origin = `http://127.0.0.1:${PORT}`;
// Each context starts empty. Seed the connection before the first navigation so
// a setup reload can't cancel the studio's in-flight Wasm initialization.
const connection = {
  id: 'c1', name: 'claude', provider: 'anthropic', model: 'claude-opus-5-5',
  baseURL: 'https://stub.wubl.test', effort: 'medium', color: '#FF8A3D', secret: { plain: 'sk-ant-test' },
};
const storageState = {
  cookies: [],
  origins: [{ origin, localStorage: [
    { name: 'wubl.connections', value: JSON.stringify({ list: [connection], def: connection.id }) },
    { name: 'wubl.vault.skip', value: '1' },
  ] }],
};
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', ...(process.env.WUBL_PORT ? ['--port', PORT, '--strictPort'] : [])], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

const RICH = [
  '## Bassline on track 2',
  '',
  'I wrote a **four-bar** bassline in *A minor* and set `CUTOFF` to 0.42.',
  '',
  '1. Root notes on the downbeats',
  '2. A passing tone into bar 3',
  '   - ghost notes at velocity 0.3',
  '',
  '| Track | Gain |',
  '|:--|--:|',
  '| bass | -6 dB |',
  '| kick | -3 dB |',
  '',
  '```js',
  'set_param(2, "cutoff", 0.42)',
  '```',
  '',
  '> Turn it down if it gets muddy.',
  '',
  'Docs: [the guide](https://wubl.one/guide/) · <img src=x onerror="window.__pwned=1"> · [click me](javascript:window.__pwned=2) · ![pixel](https://tracker.example/p.gif) <script>window.__pwned=3</script>',
].join('\n');
const LONG = (n) => [`Reply ${n}, part one.`, '', ...Array.from({ length: 14 }, (_, i) => `- point ${i + 1} of reply ${n}: a line long enough to wrap in the narrow panel at the smallest window`), '', `End of reply ${n}.`].join('\n');

let replies = [];
function reply(body) {
  const n = body.messages.filter((m) => m.role === 'user').length;
  const text = replies[Math.min(n, replies.length) - 1] ?? 'ok';
  return { id: `m${n}`, type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } };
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
/** Select a reply's text with the mouse, as a person would. */
async function dragSelect(locator) {
  const b = await locator.boundingBox();
  await page.mouse.move(b.x + 2, b.y + 6);
  await page.mouse.down();
  await page.mouse.move(b.x + Math.min(b.width - 4, 220), b.y + 6, { steps: 6 });
  await page.mouse.up();
}
const clip = () => ev(() => navigator.clipboard.readText());

try {
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }

  for (const [engine, launch] of [['chromium', () => chromium.launch({ headless: true, args: ['--headless=new', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] })],
    ['firefox', () => firefox.launch({ headless: true, firefoxUserPrefs: { 'dom.events.asyncClipboard.readText': true, 'dom.events.testing.asyncClipboard': true, 'media.autoplay.default': 0, 'media.volume_scale': '0.0' } })]]) {
    const browser = await launch();
    for (const [w, h] of [[1440, 900], [1180, 600]]) {
      const at = `${engine} ${w}×${h}`;
      const context = await browser.newContext({ storageState, viewport: { width: w, height: h }, deviceScaleFactor: engine === 'chromium' ? 2 : 1 });
      if (engine === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
      page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      const outside = [];
      page.on('request', (r) => { if (/tracker\.example|wubl\.one\/guide/.test(r.url())) outside.push(r.url()); });
      page.on('popup', (p) => outside.push(`popup ${p.url()}`));
      await page.route('https://stub.wubl.test/**', async (route) => {
        const req = route.request();
        const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' };
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        await new Promise((r) => setTimeout(r, 150));
        await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(reply(JSON.parse(req.postData()))) });
      });
      await page.goto(`${origin}/?starter`);
      await page.mouse.click(w / 2, h / 2);
      await page.waitForFunction(() => window.__wubl?.devices.length >= 7, null, { timeout: 30000 });
      await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
      await page.locator('[data-agent] textarea').waitFor();

      // 1. Markdown, safely.
      replies = [RICH];
      await turn('Write a bassline on track 2');
      const md = await ev(() => {
        const t = [...document.querySelectorAll('[data-agent] .t')].at(-1);
        return {
          h: !!t.querySelector('h4'), strong: t.querySelector('strong')?.textContent, em: t.querySelector('em')?.textContent, code: t.querySelector('p code')?.textContent,
          ol: t.querySelectorAll('ol > li').length, nested: !!t.querySelector('ol li ul li'), table: t.querySelectorAll('table td').length, pre: t.querySelector('pre code')?.textContent,
          quote: !!t.querySelector('blockquote'),
          img: document.querySelectorAll('[data-agent] img').length, script: t.querySelectorAll('script').length,
          hrefs: [...t.querySelectorAll('a')].map((a) => a.getAttribute('href')),
          literal: t.textContent.includes('<img src=x onerror="window.__pwned=1">') && t.textContent.includes('<script>window.__pwned=3</script>'),
        };
      });
      check(`${at} markdown: heading, bold, italic, code, lists, table, code block, quote`, md.h && md.strong === 'four-bar' && md.em === 'A minor' && md.code === 'CUTOFF' && md.ol === 2 && md.nested && md.table === 4 && md.pre === 'set_param(2, "cutoff", 0.42)' && md.quote, JSON.stringify(md));
      check(`${at} markdown: no element from the reply's HTML, raw HTML shown as text`, md.img === 0 && md.script === 0 && md.literal, JSON.stringify(md));
      check(`${at} markdown: only the http link is a link (no javascript:, the image is a link)`, JSON.stringify(md.hrefs) === JSON.stringify(['https://wubl.one/guide/', 'https://tracker.example/p.gif']), JSON.stringify(md.hrefs));
      await page.locator('[data-agent] .t a', { hasText: 'the guide' }).evaluate((a) => a.getAttribute('target') + ' ' + a.getAttribute('rel')).then((v) => check(`${at} markdown: links open in a new tab without an opener`, v === '_blank noopener noreferrer nofollow', v));
      await page.waitForTimeout(300);
      check(`${at} markdown: nothing ran and nothing loaded`, (await ev(() => window.__pwned)) === undefined && !outside.length, JSON.stringify(outside));
      if (shots && engine === 'chromium' && w === 1440) await page.locator('[data-agent]').screenshot({ path: join(shotDir, 'markdown.png') });

      // 2. One-click copy of the reply, as written.
      await page.locator('[data-copy-reply]').last().click();
      await page.waitForTimeout(150);
      check(`${at} copy reply: one click puts the whole reply (markdown) on the clipboard`, (await clip()) === RICH);
      const label = await page.locator('[data-copy-reply]').last().textContent();
      check(`${at} copy reply: the button says so`, /COPIED/.test(label), label);
      if (shots && engine === 'chromium' && w === 1440) await page.locator('[data-agent] .logwrap').screenshot({ path: join(shotDir, 'copy-reply.png') });
      await page.locator('[data-agent] [data-code]').last().hover();
      await page.locator('[data-copy-code]').last().click();
      await page.waitForTimeout(100);
      check(`${at} copy code: a code block copies on its own`, (await clip()) === 'set_param(2, "cutoff", 0.42)');

      // 3. ⌘C/Ctrl+C on a selection copies the text (not a clip), and ⌘V/Ctrl+V pastes it into the composer.
      await ev(() => navigator.clipboard.writeText('-'));
      const para = page.locator('[data-agent] .t p').first();
      /** Bring the paragraph into view below the pinned prompt bar. */
      const show = () => para.evaluate((p) => { const l = p.closest('.log'); l.scrollTop += p.getBoundingClientRect().top - l.getBoundingClientRect().top - 60; l.dispatchEvent(new Event('scroll')); });
      await show();
      await page.waitForTimeout(100);
      await dragSelect(para);
      const selected = await ev(() => getSelection().rangeCount ? getSelection().getRangeAt(0).toString() : '');
      await ev(() => { window.__keys = []; window.addEventListener('keydown', (e) => window.__keys.push(e.defaultPrevented), { once: true }); });
      const flashes = await ev(() => document.querySelector('[data-flash]')?.textContent ?? '');
      await page.keyboard.press('ControlOrMeta+c');
      await page.waitForTimeout(150);
      const copied = await clip();
      check(`${at} ⌘C: the selected reply text is copied`, selected.length > 10 && copied === selected, `${JSON.stringify(selected)} → ${JSON.stringify(copied)}`);
      check(`${at} ⌘C: the studio leaves the key to the browser`, (await ev(() => window.__keys[0])) === false && (await ev(() => document.querySelector('[data-flash]')?.textContent ?? '')) === flashes);
      const box = page.locator('[data-agent] textarea');
      await box.fill('');
      await box.focus();
      await page.keyboard.press('ControlOrMeta+v');
      await page.waitForTimeout(100);
      check(`${at} ⌘V: pastes into the composer`, (await box.inputValue()) === selected, JSON.stringify(await box.inputValue()));

      // A selection left in the chat doesn't take over ⌘C once a clip is clicked: that still copies the clip.
      await show();
      await page.waitForTimeout(100);
      await dragSelect(para);
      await page.locator('[data-drop-cell].filled').first().click();
      const clipFlash = await ev(() => !window.__wubl.clipboard);
      await page.keyboard.press('ControlOrMeta+c');
      await page.waitForTimeout(100);
      const clipped = await ev(() => !!window.__wubl.clipboard);
      check(`${at} ⌘C after clicking a clip copies the clip, not old chat text`, clipFlash && clipped, String(clipped));

      // 4. Right-click: Copy on a selection, Paste in the composer.
      await ev(() => navigator.clipboard.writeText('-'));
      await show();
      await page.waitForTimeout(100);
      await dragSelect(para);
      const b = await para.boundingBox();
      await page.mouse.click(b.x + 30, b.y + 6, { button: 'right' });
      const items = await page.locator('[data-context-menu] [role="menuitem"]').allTextContents();
      check(`${at} right-click: a selection offers Copy (and the reply)`, items.some((t) => /^Copy/.test(t.trim())) && items.some((t) => /Copy reply/.test(t)), JSON.stringify(items));
      if (shots && engine === 'chromium' && w === 1440) await page.locator('[data-agent]').screenshot({ path: join(shotDir, 'context-menu.png') });
      await page.locator('[data-context-menu] [role="menuitem"]', { hasText: /^\s*Copy\s*⌘C/ }).first().click();
      await page.waitForTimeout(150);
      check(`${at} right-click Copy: copies the selection`, (await clip()) === selected, JSON.stringify(await clip()));
      await box.fill('take: ');
      await box.click({ button: 'right' });
      await page.locator('[data-context-menu] [role="menuitem"]', { hasText: 'Paste' }).click();
      await page.waitForTimeout(150);
      check(`${at} right-click Paste: pastes into the composer`, (await box.inputValue()) === `take: ${selected}`, JSON.stringify(await box.inputValue()));
      await box.fill('');

      // 5. A long conversation: the prompt of the reply being read is pinned, ▲ ▼ step between prompts.
      replies = [RICH, LONG(2), LONG(3), LONG(4)];
      for (const n of [2, 3, 4]) await turn(`Prompt number ${n}: tell me about part ${n}`);
      const log = page.locator('[data-agent] .log');
      // Read the middle of reply 3.
      await ev(() => { const l = document.querySelector('[data-agent] .log'); const t = [...l.querySelectorAll('.t')].find((x) => x.textContent.includes('point 9 of reply 3')); l.scrollTop += t.querySelector('li:nth-child(9)').getBoundingClientRect().top - l.getBoundingClientRect().top - 40; l.dispatchEvent(new Event('scroll')); });
      await page.waitForTimeout(250);
      const pin = await page.locator('[data-prompt-pin]').textContent().catch(() => null);
      check(`${at} navigate: reading a reply pins its prompt at the top`, /Prompt number 3/.test(pin ?? ''), pin);
      check(`${at} navigate: ↓ LATEST shows away from the end`, await page.locator('[data-nav-latest]').isVisible());
      if (shots && engine === 'chromium') await page.locator('[data-agent]').screenshot({ path: join(shotDir, `navigate-${w}.png`) });
      const promptTop = (n) => ev((n) => { const l = document.querySelector('[data-agent] .log'); const p = [...l.querySelectorAll('[data-prompt]')].find((x) => x.textContent.includes(`Prompt number ${n}`)); return Math.round(p.getBoundingClientRect().top - l.getBoundingClientRect().top); }, n);
      await page.locator('[data-prompt-pin]').click();
      await page.waitForTimeout(700);
      const t3 = await promptTop(3);
      check(`${at} navigate: the pin goes back to its prompt`, t3 >= 0 && t3 < 30, String(t3));
      await page.locator('[data-nav-prev]').click();
      await page.waitForTimeout(700);
      const t2 = await promptTop(2);
      check(`${at} navigate: ▲ goes to the prompt before`, t2 >= 0 && t2 < 30, String(t2));
      await page.locator('[data-nav-next]').click();
      await page.waitForTimeout(700);
      check(`${at} navigate: ▼ goes to the next prompt`, Math.abs((await promptTop(3)) - 6) < 30, String(await promptTop(3)));
      await log.focus();
      await page.keyboard.press('Alt+ArrowDown');
      await page.waitForTimeout(700);
      check(`${at} navigate: ⌥↓ in the log steps to the next prompt`, Math.abs((await promptTop(4)) - 6) < 30, String(await promptTop(4)));
      await page.locator('[data-nav-latest]').click();
      await page.waitForTimeout(700);
      const end = await ev(() => { const l = document.querySelector('[data-agent] .log'); return l.scrollHeight - l.scrollTop - l.clientHeight; });
      const pinEnd = await page.locator('[data-prompt-pin]').textContent().catch(() => '');
      check(`${at} navigate: ↓ LATEST returns to the end, and goes`, end < 4 && !(await page.locator('[data-nav-latest]').count()), String(end));
      check(`${at} navigate: at the end of a long reply, its own prompt is the one pinned`, /Prompt number 4/.test(pinEnd), pinEnd);
      // Sending still follows the conversation (the controls don't fight it).
      replies = [RICH, LONG(2), LONG(3), LONG(4), 'Short one.'];
      await turn('Prompt number 5');
      check(`${at} navigate: a new turn's reply is in view`, await ev(() => { const l = document.querySelector('[data-agent] .log'); const r = l.querySelector('[data-reply]'); const top = r.getBoundingClientRect().top - l.getBoundingClientRect().top; return top >= 0 && top < l.clientHeight - 16; }));

      check(`${at} no page errors`, !errors.length, errors.join(' | '));
      await context.close();
    }
    await browser.close();
  }
} catch (e) {
  console.error(e);
  failures++;
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
