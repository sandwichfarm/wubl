// node tests/e2e/render-controls.mjs after building the studio. WUBL_SHOTS=1 also captures both studio sizes.
// Use the actual export and WebMCP preview, withholding one instrument's blocks so even a fast render stays open.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { previewOrigin, startPreview } from '../../apps/studio/test/preview.mjs';
import { checkControls, checkEdits, checkRefusals, checkRestored, checkStatus, control, deck, play } from './render/controls.mjs';

async function starter(page) {
  await page.route('**/*', (route) => new URL(route.request().url()).origin === previewOrigin ? route.continue() : route.abort());
  await page.routeWebSocket('**/*', (socket) => socket.close());
  await page.addInitScript(() => {
    if (window !== top) return;
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: undefined });
    window.tools = {};
    Object.defineProperty(document, 'modelContext', {
      value: { registerTool(tool) { window.tools[tool.name] = tool.execute; } },
    });
    localStorage.setItem('wubl.webmcp', '1');
    localStorage.setItem('wubl.agent', JSON.stringify({
      apiKey: 'sk-ant-test', model: 'claude-opus-5-5', effort: 'medium', baseURL: location.origin + '/stub',
    }));
    const targets = [
      { kind: 'transport', action: 'play' }, { kind: 'transport', action: 'record' },
      { kind: 'scene', row: 0 }, { kind: 'volume', track: 0 },
    ];
    localStorage.setItem('wubl.midi', JSON.stringify(targets.map((target, i) => ({ type: 'cc', number: 10 + i, channel: 1, target }))));
  });
  await page.goto(previewOrigin + '/?starter');
  await page.mouse.click(720, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 7 && window.__wubl.devices.every((d) => d.status === 'streaming'));
  await page.waitForFunction(() => window.__wubl.status !== 'loading modules');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__wubl.placeScene(0, 0));
  await deck(page);
}

async function chat(page) {
  await page.evaluate(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  await page.locator('[data-vault-setup], [data-agent] textarea').first().waitFor();
  if (await page.locator('[data-vault-setup]').isVisible()) {
    for (const n of [1, 2]) await page.locator(`[data-pass${n}]`).fill('disposable-browser-passphrase');
    await page.locator('[data-encrypt]').click();
  }
  return page.locator('[data-agent] textarea');
}

async function agentTurn(page) {
  const reply = Promise.withResolvers();
  await page.route(previewOrigin + '/stub/**', async (route) => {
    await reply.promise;
    await route.fulfill({ json: {
      id: 'local', type: 'message', role: 'assistant', model: route.request().postDataJSON().model,
      content: [{ type: 'text', text: 'Ready.' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 1 },
    } });
  });
  const input = await chat(page);
  await input.fill('Say ready');
  await input.press('Enter');
  await page.locator('[data-busy]').waitFor();
  try {
    await checkStatus(page, false, false);
    await checkControls(page, false);
    await togglePlayback(page);
    await chat(page);
    assert.ok(await page.locator('[data-busy]').isVisible(), 'agent turn still pending');
  } finally {
    reply.resolve();
  }
  await page.getByText('Ready.', { exact: true }).waitFor();
  console.log('PASS  pending chat alone leaves the studio available');
}

async function beginPreview(page, outcome) {
  // An agent can start a preview while a person has options open or is focused on Play.
  const dialog = { failure: 'bounce', cancel: 'export' }[outcome];
  if (dialog) await page.keyboard.press(dialog === 'bounce' ? 'ControlOrMeta+b' : 'ControlOrMeta+e');
  const button = page.locator(dialog ? `[data-${dialog}-go]` : play);
  await control(button, false);
  await page.evaluate(() => {
    window.preview = window.tools.wubl_render_preview({ range: { bars: [1, 4] }, stems: true, fresh: true });
  });
  await page.waitForFunction(() => window.holding);
  assert.ok(await button.evaluate((b) => document.activeElement === b), 'starting a render retains focus');
  await control(button, true);
  if (dialog) {
    await button.press('Enter');
    assert.ok(await button.isVisible(), 'blocked dialog stays open');
    await page.keyboard.press('Escape');
    await button.waitFor({ state: 'hidden' });
  }
}

function hold(page, afterBlocks) {
  return page.evaluate((after) => {
    const studio = window.__wubl.studio;
    const drums = [...studio.devices.values()].find((d) => d.info.slot === 0 && d.info.track === 0);
    const handle = drums.handle, send = handle.send, kept = [];
    let blocks = 0;
    handle.send = (m) => {
      if (studio.renderScheduler && m.type === 'render' && ++blocks > after) {
        // Give the UI checks time to run. The quiet-module case then advances the real stall detector.
        studio.renderWatch.stallMs = 120000;
        kept.push(m);
        window.holding = true;
      } else send.call(handle, m);
    };
    window.release = (resume = true) => {
      handle.send = send;
      if (resume) for (const m of kept) send.call(handle, m);
    };
  }, afterBlocks);
}

async function begin(page, source, outcome) {
  await hold(page, 145);
  if (source === 'agent') return beginPreview(page, outcome);
  await page.locator('[data-export-open]').click();
  await page.locator('[data-export-go]').click();
  await page.waitForFunction(() => window.holding);
  await hide(page);
  await page.keyboard.press('ControlOrMeta+e');
  assert.ok(await page.locator('[data-export-cancel]').isEnabled());
  await hide(page);
}

async function hide(page) {
  await page.locator('[data-export-hide]').click();
  await page.locator('[data-export-stage]').waitFor({ state: 'hidden' });
}

async function bounce(page) {
  await hold(page, 8);
  await page.keyboard.press('ControlOrMeta+b');
  await page.locator('[data-bounce-go]').click();
  await page.waitForFunction(() => window.holding);
  await page.locator('[data-bounce-hide]').click();
  await page.locator('[data-bounce-dialog]').waitFor({ state: 'hidden' });
  await control(page.locator(play), true);
  await page.locator('[data-bounce-show]').click();
  await page.locator('[data-bounce-cancel]').click();
  await page.locator('[data-bounce-go]').waitFor();
  assert.match(await page.locator('[data-bounce-result]').innerText(), /cancel|stop/i);
  await page.keyboard.press('Escape');
  await checkStatus(page, false, false);
  await control(page.locator(play), false);
  console.log('PASS  hide, show and cancel a bounce');
}

async function cancelWaiting(page) {
  await page.evaluate(() => { window.__wubl.studio.renderWatch.stallMs = 100; });
  await page.locator('[data-export-open]').click();
  await page.locator('[data-export-waiting]').waitFor();
  await hide(page);
  await checkControls(page, true, 'export');
  await page.locator('[data-export-open]').click();
  await page.locator('[data-export-waiting]').waitFor();
  await page.locator('[data-export-cancel]').click();
  await page.locator('[data-export-stage=options]').waitFor();
  await page.keyboard.press('Escape');
}

async function finish(page, source, outcome) {
  if (outcome === 'success') await page.locator('[data-render-face]').focus();
  if (outcome === 'cancel') {
    if (source === 'agent') await page.locator('[data-render-cancel]').click();
    else await cancelWaiting(page);
  } else {
    await page.evaluate((fail) => {
      if (fail) window.__wubl.studio.renderScheduler.stop();
      window.release();
    }, outcome === 'failure');
  }
  await page.waitForFunction(() => !window.__wubl.studio.exporting);
  if (outcome === 'cancel') await page.evaluate(() => window.release(false));
  if (outcome === 'success') {
    await page.waitForFunction(() => {
      const s = window.__wubl;
      const id = s.selectedDevice.id, frame = s.studio.frameOf(id);
      return document.activeElement === (frame.dataset.interactive ? frame : s.slotFor(id).el);
    });
  }
  if (source === 'agent') {
    const result = JSON.parse(await page.evaluate(() => window.preview));
    if (outcome === 'success') assert.ok(result.render, JSON.stringify(result).slice(0, 300));
    else assert.match(result.error, outcome === 'failure' ? /stopped|incomplete/i : /cancel/i);
  } else if (outcome !== 'cancel') {
    const stage = outcome === 'failure' ? 'failed' : 'done';
    await page.locator(`[data-export-chip="${stage}"]`).waitFor();
  }
  await checkStatus(page, false, false);
  await checkControls(page, false);
  await togglePlayback(page);
}

async function togglePlayback(page) {
  for (const playing of [true, false]) {
    await page.locator(play).click();
    await page.waitForFunction((wanted) => window.__wubl.playing === wanted, playing);
  }
}

async function capture(page, name) {
  // Let the transient result of the input checks clear before photographing the edited song.
  if (process.env.WUBL_SHOTS === '1' && name.endsWith('-edited')) await page.waitForFunction(() => !window.__wubl.status);
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  for (const [width, height] of [[1180, 600], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    const clipped = await page.evaluate(() => {
      const visible = '[data-render-status], [data-render-edits], [data-render-cancel], [data-export-chip]';
      return [...document.querySelectorAll(visible)].filter((el) => {
        const r = el.getBoundingClientRect();
        return !r.width || r.right > innerWidth || r.bottom > innerHeight || el.scrollWidth > el.clientWidth;
      }).map((el) => el.textContent);
    });
    assert.deepEqual(clipped, [], `render controls fit at ${width} × ${height}`);
    const dials = await page.locator('.deck .encs svg').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
    assert.equal(dials.length, 4);
    assert.ok(dials.every((r, i) => r.width > 0 && (!i || dials[i - 1].right <= r.left)), 'deck encoders fit');
    if (process.env.WUBL_SHOTS !== '1') continue;
    const path = join(process.env.WUBL_SHOT_DIR ?? 'docs/screenshots', `render-${name}-${width}x${height}.png`);
    await page.screenshot({ path, animations: 'disabled' });
  }
}

async function run(page, source, outcome) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await starter(page);
  await begin(page, source, outcome);
  if (outcome === 'success') await capture(page, source);
  await checkStatus(page, true, false);
  if (source === 'agent') assert.ok(await page.locator('[data-render-cancel]').isEnabled());
  await checkControls(page, true, source);
  await checkRefusals(page, source);
  await checkEdits(page);
  const edited = await page.evaluate(() => window.__wubl.project);
  const input = await chat(page);
  await input.fill('Keep this draft');
  assert.equal(await input.inputValue(), 'Keep this draft');
  await deck(page);
  await checkStatus(page, true, true);
  if (outcome === 'success') await capture(page, source + '-edited');
  await finish(page, source, outcome);
  assert.deepEqual(await page.evaluate(() => window.__wubl.studio.project), edited, 'the engine takes the edited song');
  await checkRestored(page);
  assert.deepEqual(errors, []);
  console.log(`PASS  ${source} render • ${outcome} • controls and edits`);
}

const server = await startPreview();
let browser;
try {
  browser = await chromium.launch({ headless: true, args: [
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--password-store=basic', '--use-mock-keychain',
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
  ] });
  const open = async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10000);
    return page;
  };
  for (const source of ['export', 'agent']) {
    for (const outcome of ['success', 'failure', 'cancel']) {
      const page = await open();
      try {
        await run(page, source, outcome);
      } catch (error) {
        console.error(`FAIL  ${source} render • ${outcome}`, error);
        process.exitCode = 1;
      } finally {
        await page.close();
      }
    }
  }
  for (const test of [agentTurn, bounce]) {
    const page = await open();
    await starter(page);
    await test(page);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
