import assert from 'node:assert/strict';
import { FUZZSAW } from '../../e2e/fixtures/modules.mjs';

// Keep the tool registry inside this page and make withdrawal observable.
export async function configure(page) {
  await page.addInitScript(() => {
    if (self !== top) return;
    if (sessionStorage.getItem('without-webmcp')) {
      for (const host of [document, navigator]) Object.defineProperty(host, 'modelContext', { value: undefined });
      return;
    }
    const tools = new Map();
    window.benchTools = tools;
    Object.defineProperty(document, 'modelContext', { value: {
      registerTool({ name, execute }, { signal }) {
        tools.set(name, execute);
        signal.addEventListener('abort', () => tools.delete(name));
      },
    } });
  });
}

export async function registration(page, enabled) {
  await page.locator('[data-settings-open]').click();
  await page.locator('[data-settings-section="connect"]').click();
  const row = page.locator('[data-setting-row="connect.webmcp"]');
  await row.locator('[data-value="' + enabled + '"]').click();
  await page.waitForFunction(on => window.benchTools.has('wubl_compare_modules') === on, enabled);
  await page.keyboard.press('Escape');
  await page.locator('[data-settings]').waitFor({ state: 'hidden' });
}

export async function run(page, name, input) {
  const result = await page.evaluate(async ([id, args]) => {
    const call = window.benchTools.get('wubl_' + id);
    return JSON.parse(await call(args));
  }, [name, input]);
  assert.ifError(result.error);
  return result;
}

async function versions(page) {
  const track = await page.evaluate(() => {
    const s = window.__wubl;
    s.setAgentMode('autopilot');
    s.addTrack({ name: 'Bench', at: s.project.tracks.length });
    return s.track + 1;
  });
  const v1 = await run(page, 'create_module', { track, name: 'FUZZSAW', code: FUZZSAW });
  assert.equal(v1.ok, true, v1.reason);
  // An exact half-volume edit must null after matching, while breaking a
  // one-decibel loudness tolerance even if the machine's CPU cost varies.
  const code = FUZZSAW.replace('filter.lp * level;', 'filter.lp * level * 0.5;');
  const v2 = await run(page, 'patch_module', { module: v1.module, code, test: false });
  assert.equal(v2.version, 2, v2.reason);
  await page.evaluate(n => {
    const s = window.__wubl;
    s.track = n - 1;
    s.deviceSlot = 0;
    s.setLayout(l => ({ ...l, right: { open: true, view: 'bench' } }));
  }, track);
  return { module: v2.module, code };
}

async function compare(page, module) {
  await page.locator('[data-bench-compare-btn]').click();
  const label = await page.locator('[data-bench-compare]').innerText();
  assert.match(label, /FUZZSAW v1.*FUZZSAW v2.*\+6 dB/i);
  const result = await page.evaluate(() => window.__wubl.bench.compare);
  // Bench treats residuals below -40 dB after perceptual matching as a null.
  assert.ok(result.null_db < -40, 'Matched residual ' + result.null_db + ' dB');
  const comparison = await run(page, 'compare_modules', {
    module, version: 1, version_b: 2, seconds: 0.5, preserve: { loudness_db: 1 },
  });
  assert.equal(comparison.regression.kept, false);
  const list = page.locator('[data-bench-regression] li');
  assert.equal(await list.count(), comparison.regression.checks.length);
  assert.match(await list.filter({ hasText: 'perceived loudness' }).innerText(), /CHANGED.*±1 dB/s);
  assert.match(await list.filter({ hasText: 'stereo width' }).innerText(), /KEPT/);
}

async function rejectUnchanged(page, version) {
  await page.locator('[data-bench-source]').click();
  const editor = page.locator('[data-bench-code]');
  await page.waitForFunction(code => document.querySelector('[data-bench-code]')?.value === code, version.code);
  await editor.press('End');
  await editor.press('Space');
  await editor.press('Backspace');
  assert.equal(await editor.inputValue(), version.code);
  await page.locator('[data-bench-apply]').click();
  const error = page.locator('[data-bench] p.err');
  assert.match(await error.innerText(), /edits change nothing/);
  const source = await run(page, 'get_module_source', { module: version.module });
  assert.equal(source.latest, 2);
  assert.equal(source.code, version.code);
}

export async function bench(page) {
  await registration(page, true);
  const version = await versions(page);
  await compare(page, version.module);
  await rejectUnchanged(page, version);
  await registration(page, false);
  assert.equal(await page.evaluate(() => window.benchTools.size), 0);
}
