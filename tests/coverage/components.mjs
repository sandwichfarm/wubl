// Run real Studio components against small, isolated view models. Browser
// contexts have no credentials, relay sockets or access to remote origins.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';

async function registry(page) {
  const channel = page.getByLabel('Input channel', { exact: true });
  const alias = page.getByLabel('Port name', { exact: true });
  await channel.selectOption('7');
  await alias.fill('Sequencer');
  await alias.press('Enter');
  await alias.blur();
  const values = () => page.evaluate(() => JSON.parse(localStorage.getItem('wubl.settings')));
  assert.equal((await values())['midi.source'], 7);
  assert.equal((await values())['midi.alias'], 'Sequence');
  await page.reload();
  assert.equal(await channel.inputValue(), '7');
  assert.equal(await alias.inputValue(), 'Sequence');
  await page.getByRole('button', { name: 'Reset Input channel' }).click();
  assert.equal(await channel.inputValue(), '1');
  assert.equal(await alias.inputValue(), 'Sequence');
}

async function prism(page) {
  const bar = page.locator('[data-param="fmix"]');
  const label = bar => bar.locator('i').evaluate(fill => [
    parseFloat(fill.style.left), parseFloat(fill.style.width), fill.nextElementSibling.textContent,
  ]);
  assert.deepEqual(await label(bar), [0, 25, '25%']);
  assert.deepEqual(await label(page.locator('[data-param="fpan"]')), [25, 25, '-50%']);
  const { x, y, width, height } = await bar.boundingBox();
  await page.mouse.move(x + 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 2 + width / 2, y + height / 2);
  await page.mouse.up();
  assert.deepEqual(await label(bar), [0, 75, '75%']);
  await bar.dblclick();
  assert.deepEqual(await label(bar), [0, 100, '100%']);
}

async function panel(page) {
  const tools = page.getByRole('button', { name: 'Zoom' });
  assert.equal(await tools.count(), 1);
  assert.equal(await tools.evaluate(el => el.closest('.pane').getAttribute('aria-label')), 'Editor pane');
  assert.equal(await page.getByRole('tab', { name: 'STEPS' }).getAttribute('aria-selected'), 'true');
  assert.equal(await page.getByText('Steps', { exact: true }).count(), 1);
}

async function modifiedGlyph(page) {
  const glyphs = page.getByRole('img', { name: 'MODIFIED', exact: true });
  assert.equal(await glyphs.locator('.lbl').innerText(), 'MODIFIED');
  const styles = await glyphs.locator('.gl').evaluateAll(dots => dots.map(dot => {
    const css = getComputedStyle(dot);
    return [dot.style.width, css.borderWidth, css.borderStyle, css.borderColor, css.backgroundColor];
  }));
  assert.deepEqual(styles, [
    ['14px', '3px', 'solid', 'rgb(31, 209, 138)', 'rgb(255, 107, 26)'],
    ['10px', '2px', 'solid', 'rgb(31, 209, 138)', 'rgb(255, 107, 26)'],
  ]);
}

async function readOnly(page, requestSignIn) {
  const prompt = page.getByRole('dialog', { name: 'Sign' });
  await prompt.getByText('This account only looks').waitFor();
  assert.equal(await prompt.locator('input').count(), 0);
  assert.equal(await prompt.getByRole('button', { name: 'SIGN', exact: true }).count(), 0);
  await prompt.getByRole('button', { name: requestSignIn ? 'SIGN IN' : 'LATER' }).click();
  await prompt.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => window.decisions), ['later']);
  assert.equal(await page.evaluate(() => window.wantsSignIn()), requestSignIn);
}

async function waiting(page) {
  const prompts = () => page.evaluate(() => window.resends);
  await page.locator('[data-nostr-remote-wait]').waitFor();
  await page.clock.runFor(1000);
  assert.deepEqual(await prompts(), []);
  await page.clock.runFor(1000);
  assert.deepEqual(await prompts(), ['save']);
  await page.clock.runFor(5000);
  assert.deepEqual(await prompts(), ['save']);
  await page.locator('[data-nostr-remote-resend]').click();
  assert.deepEqual(await prompts(), ['save', 'save']);
}

async function editions(page) {
  await page.waitForFunction(() => typeof window.checkEditions === 'function');
  const { id, before, after } = await page.evaluate(() => window.checkEditions());
  assert.ok(id);
  assert.deepEqual(before, [null, id]);
  assert.deepEqual(after, [id, null]);
}

async function feedFormats(page) {
  const pending = page.locator('[data-nostr-discover-soon]');
  const open = page.locator('[data-nostr-discover-open]');
  await pending.waitFor();
  assert.equal(await pending.isDisabled(), true);
  assert.equal(await open.count(), 0);
  await page.locator('[data-nostr-discover-row="known"]').click();
  assert.equal(await open.getAttribute('data-nostr-discover-open'), 'known');
  assert.equal(await open.isEnabled(), true);
  assert.equal(await pending.count(), 0);
  await page.locator('[data-nostr-discover-row="future"]').click();
  await pending.waitFor();
  assert.equal(await open.count(), 0);
}

const origin = 'http://127.0.0.1/';
function assets(directory) {
  const files = readdirSync(directory, { recursive: true }).filter(file => /\.(js|css|wasm)$/.test(file));
  return new Map(files.map(file => [new URL(file.replaceAll('\\', '/'), origin).href, join(directory, file)]));
}

// Keep the debugger attached until each script in the profile has been read.
// Playwright can finish stopJSCoverage while its source requests are pending.
export async function componentSample(cdp, files, entry) {
  const { result: scripts } = await cdp.send('Profiler.takePreciseCoverage');
  const result = [];
  for (const script of scripts) {
    const file = files.get(script.url);
    if (!file) continue;
    const { scriptSource, bytecode } = await cdp.send('Debugger.getScriptSource', { scriptId: script.scriptId });
    const bytes = bytecode === undefined ? Buffer.from(scriptSource) : Buffer.from(bytecode, 'base64');
    assert(bytes.equals(readFileSync(file)), 'Unexpected browser component bytes in ' + script.url);
    result.push(script);
  }
  assert(result.some(sample => sample.url === entry), 'Missing browser component ' + entry);
  return { realm: 'page', result };
}

async function exercise({ browser, files, check, argument }) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const script = check === prism ? 'prism.js' : 'controls.js';
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url === origin + '?' + check.name) return route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><main></main><script type="module" src="/' + script + '"></script>' });
    return files.has(url) ? route.fulfill({ path: files.get(url) }) : route.abort();
  });
  if (check === waiting) {
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
  }
  page.setDefaultTimeout(5000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Debugger.enable');
  await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  await page.goto(origin + '?' + check.name);
  assert.deepEqual(errors, []);
  await check(page, argument);
  assert.deepEqual(errors, []);
  const sample = await componentSample(cdp, files, origin + script);
  await page.close();
  return sample;
}

export async function componentProfiles(root, directory) {
  const studio = join(root, 'apps/studio');
  const input = { controls: join(studio, 'test/fixtures/component-controls.mjs'), prism: join(root, 'devices/prism/test/controls.mjs') };
  await build({
    root: studio, configLoader: 'native', mode: 'e2e', publicDir: false,
    build: { outDir: directory, emptyOutDir: true, minify: false, sourcemap: 'hidden',
      rolldownOptions: { input, output: { entryFileNames: '[name].js' } } },
  });
  const files = assets(directory);
  const browser = await chromium.launch({ headless: true, args: [
    '--mute-audio', '--use-mock-keychain', '--password-store=basic', '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:1',
  ] });
  try {
    const profiles = [];
    const cases = [[prism], [panel], [registry], [modifiedGlyph], [readOnly, false], [readOnly, true], [waiting], [editions], [feedFormats]];
    for (const [check, argument] of cases) {
      profiles.push(await exercise({ browser, files, check, argument }));
    }
    return profiles;
  } finally { await browser.close(); }
}
