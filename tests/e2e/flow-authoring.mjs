// Run against a built Studio. Every page uses a fresh profile and a localhost-only network.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { launchBrowser, observeStudio } from './fixtures/static-probe.mjs';
import { previewOrigin, startPreview } from '../../apps/studio/test/preview.mjs';

const kindOf = text => 'flow:' + createHash('sha256').update(text).digest('hex');
const selection = { track: 5, chain: 0 };
const source = page => page.locator('[data-bench-code]');
const click = (page, name) => page.locator('[data-bench-' + name + ']').click();

function connect() {
  if (window !== window.top) return;
  window.authorTools = new Map();
  Object.defineProperty(document, 'modelContext', {
    value: { registerTool: tool => window.authorTools.set(tool.name, tool) },
  });
  localStorage.setItem('wubl.webmcp', '1');
  window.heard = [];
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    if (this.buffer) {
      const samples = this.buffer.getChannelData(0);
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
      window.heard.push({ frames: samples.length, peak });
    }
    return start.apply(this, args);
  };
}

async function start(browser, errors) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    // WebKit exposes the opaque iframe's in-memory worker as an XHR.
    if (url.origin === previewOrigin || /^blob:null\/[\da-f-]+$/i.test(url.href)) return route.continue();
    errors.push('Unexpected authoring request to ' + url.origin);
    return route.abort();
  });
  await page.addInitScript(observeStudio);
  await page.addInitScript(connect);
  await page.goto(previewOrigin + '/?starter');
  await page.waitForFunction(() => window.__wubl?.studio.ctx && window.authorTools.has('wubl_create_module'));
  await page.keyboard.press('Shift');
  await page.evaluate(() => {
    const s = window.__wubl;
    s.setAgentMode('autopilot');
    s.track = 4;
    s.deviceSlot = 0;
    s.setLayout(l => ({ ...l, right: { open: true, view: 'bench' } }));
  });
  await page.locator('[data-bench-new]').waitFor();
  // Disable even the local preview. The first audition and ZIP import must use the loaded runtime.
  await page.context().setOffline(true);
  return page;
}

async function run(page, name, input) {
  return JSON.parse(await page.evaluate(([name, args]) =>
    window.authorTools.get('wubl_' + name).execute(args), [name, input]));
}

async function settled(page) {
  await page.locator('[data-bench] [role="status"]').waitFor({ state: 'hidden', timeout: 90000 });
  const errors = await page.locator('[data-bench] .err').allTextContents();
  assert.deepEqual(errors, []);
}

async function mounted(page, kind, track = 5) {
  await page.waitForFunction(k => window.__wubl.devices.some(d => d.kind === k && d.status === 'streaming'), kind);
  const slot = await page.evaluate(t => window.__wubl.project.tracks[t - 1].instrument, track);
  assert.equal(slot.kind, kind);
  const protocol = kind.startsWith('flow:') ? 'flow' : 'napplet';
  assert.deepEqual(slot.pin, { protocol, projection: 'iframe', hash: kind.split(':')[1] });
  return slot;
}

async function create(page) {
  await click(page, 'new');
  assert.equal(await page.locator('[data-bench] .bar .t').innerText(), 'FLOW DRAFT');
  const template = await source(page).inputValue();
  assert.match(template, /window\.flow\.define/);
  const code = template.replaceAll('SINE', 'WAVE');
  await source(page).fill('<title>Bad</title><script>throw 1</script>');
  await click(page, 'install');
  assert.match(await page.locator('[data-bench] [role="alert"]').innerText(), /Invalid FLOW document/);
  await source(page).fill(code);
  const before = await page.evaluate(() => window.__wubl.project);
  await click(page, 'audition');
  await settled(page);
  assert.deepEqual(await page.evaluate(() => window.__wubl.project), before);
  const heard = await page.evaluate(() => window.heard.at(-1));
  assert.equal(heard?.frames, 48000);
  assert(heard.peak > 0.05 && heard.peak < 0.36);
  const [file] = await Promise.all([page.waitForEvent('download'), click(page, 'download')]);
  assert.equal(await readFile(await file.path(), 'utf8'), code);
  await click(page, 'install');
  await settled(page);
  await mounted(page, kindOf(code));
  assert.equal((await run(page, 'set_param', { ...selection, param: 'level', value: 0.73 })).value, 0.73);
  const slot = await mounted(page, kindOf(code));
  assert.equal(slot.params.level, 0.73);
  assert.equal((await run(page, 'get_module_source', selection)).code, code);
  return { template, code, slot };
}

async function verifySourceHistory(page, { slot, current, code, changed }) {
  // APPLY returns to REPORT. Keep SOURCE mounted across both history moves.
  await click(page, 'source');
  assert.equal(await source(page).inputValue(), changed);
  const checkVersion = async (direction, expected, text) => {
    await page.evaluate(method => window.__wubl[method](), direction);
    assert.deepEqual(await mounted(page, expected.kind), expected);
    assert.equal((await run(page, 'get_module_source', selection)).code, text);
  };
  await checkVersion('undo', slot, code);
  assert.equal(await source(page).inputValue(), code);
  await checkVersion('redo', current, changed);
  assert.equal(await source(page).inputValue(), changed);

  // History may move behind an unsaved draft. Don't replace it or allow it to
  // be applied to a different revision until the author returns or reverts.
  const draft = changed.replace('level = 0.25', 'level = 0.125');
  assert.notEqual(draft, changed);
  await source(page).fill(draft);
  await checkVersion('undo', slot, code);
  assert.equal(await source(page).inputValue(), draft);
  const apply = page.locator('[data-bench-apply]');
  assert(await apply.isDisabled());
  await checkVersion('redo', current, changed);
  assert.equal(await source(page).inputValue(), draft);
  assert(await apply.isEnabled());
  await page.getByRole('button', { name: 'REVERT', exact: true }).click();
  assert.equal(await source(page).inputValue(), changed);
  await page.locator('[data-bench]').getByRole('button', { name: 'REPORT', exact: true }).click();
}

async function revise(page, { code, slot }) {
  await click(page, 'source');
  assert.equal(await source(page).inputValue(), code);
  const changed = code.replace('level = 0.3', 'level = 0.25');
  await source(page).fill(changed);
  await click(page, 'ab');
  await settled(page);
  assert((await page.evaluate(() => window.heard.at(-1)?.frames)) > 96000);
  await click(page, 'apply');
  await settled(page);
  const current = await mounted(page, kindOf(changed));
  assert.equal(current.id, slot.id);
  assert.deepEqual(current.params, slot.params);
  assert.equal((await run(page, 'get_module_source', selection)).code, changed);
  await verifySourceHistory(page, { slot, current, code, changed });
  await click(page, 'test');
  await page.waitForFunction(() => !document.querySelector('[data-bench-test]').disabled);
  await page.locator('[data-bench-verdict]').waitFor();
  await click(page, 'compare-btn');
  await page.locator('[data-bench-compare]').waitFor();
  assert.match(await page.locator('[data-bench-compare]').innerText(), /v1.*v2/);
  return changed;
}

async function agent(page, code) {
  const draft = { code, format: 'flow', name: 'SINE' };
  const report = await run(page, 'test_module', { ...draft, checks: ['silence', 'determinism', 'blocks'] });
  assert.equal(report.verdict, 'pass', JSON.stringify(report));
  const result = await run(page, 'create_module', { ...draft, track: 6 });
  assert.equal(result.module, kindOf(code), JSON.stringify(result));
  assert.equal(result.role, 'instrument');
  assert(result.peak > 0.1);
  const entered = await run(page, 'get_module_source', { module: result.module });
  assert.equal(entered.code, code);
  assert.equal(entered.format, 'flow');
  const before = await page.evaluate(() => window.__wubl.project);
  const bad = await run(page, 'patch_module', { module: result.module, code: '<script>throw 1</script>' });
  assert.match(bad.error, /Invalid FLOW document/);
  assert.deepEqual(await page.evaluate(() => window.__wubl.project), before);
  const updated = code.replace('level = 0.3', 'level = 0.2');
  const patch = await run(page, 'patch_module', {
    module: result.module, edits: [{ old_text: 'level = 0.3', new_text: 'level = 0.2' }], test: false,
  });
  assert.equal(patch.module, kindOf(updated), JSON.stringify(patch));
  assert.equal(patch.swapped, 1);
  await mounted(page, patch.module, 6);
  assert.equal((await run(page, 'get_module_source', { track: 6, chain: 0 })).code, updated);
}

const historical = `wubl.runDevice({
  name: 'OLD', role: 'instrument',
  params: [{ id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.3 }],
  pages: [{ name: 'MAIN', params: ['level'] }],
  create({ sampleRate }) {
    let phase = 0, step = 0, level = 0.3
    return {
      noteOn(note) { step = wubl.midiToHz(note) / sampleRate },
      noteOff() { step = 0 },
      panic() { step = 0 },
      param(id, value) { level = value },
      render(out, offset, frames) {
        for (let i = offset; i < offset + frames; i++) {
          phase = (phase + step) % 1
          out[2 * i] = out[2 * i + 1] = step ? level * Math.sin(2 * Math.PI * phase) : 0
        }
      }
    }
  }
})`;

async function approve(page, name, accepted, expected) {
  const prompt = page.waitForEvent('dialog', { timeout: 60000 });
  const action = click(page, name);
  const dialog = await prompt;
  const question = dialog.message();
  await (accepted ? dialog.accept() : dialog.dismiss());
  await action;
  assert.match(question, expected);
  if (accepted) await settled(page);
  else assert.match(await page.locator('[data-bench] [role="alert"]').innerText(), /Cancelled/);
}

async function controls(page, id) {
  const { mappings } = await run(page, 'midi_map', { action: 'list' });
  const target = mappings.find(m => m.number === 14)?.target;
  const lane = await page.evaluate(id =>
    window.__wubl.arrangement.automation.find(row => row.device === id && row.param === 'level'), id);
  return { target, lane };
}

async function fork(page, template) {
  const old = await run(page, 'create_module', { name: 'OLD', code: historical, track: 7 });
  assert.match(old.module, /^sha256:/, JSON.stringify(old));
  await mounted(page, old.module, 7);
  const target = { track: 7, chain: 0 };
  await run(page, 'set_param', { ...target, param: 'level', value: 0.64 });
  const slot = await mounted(page, old.module, 7);
  assert.equal(slot.params.level, 0.64);
  await run(page, 'midi_map', { ...target, action: 'map', cc: 14, target: 'param', param: 'level' });
  await run(page, 'automation', {
    ...target, action: 'set_points', param: 'level', points: [{ bar: 1, value: 0.64 }, { bar: 2, value: 0.4 }],
  });
  const settings = await controls(page, slot.id);
  assert.deepEqual(settings.target, { ...target, target: 'param', param: 'level' });
  assert.deepEqual(settings.lane.points.map(p => p.value), [0.64, 0.4]);
  await page.evaluate(() => {
    window.__wubl.track = 6;
    window.__wubl.deviceSlot = 0;
  });
  const description = await run(page, 'describe_module', target);
  assert.equal(description.binding, 'napplet');
  assert.match(description.upgrade, /FLOW/);
  await click(page, 'source');
  assert.equal(await source(page).inputValue(), historical);
  await click(page, 'port');
  const code = template.replaceAll('SINE', 'PORT');
  await source(page).fill(code);
  await approve(page, 'fork', false, /separate local FLOW fork/);
  assert.deepEqual(await mounted(page, old.module, 7), slot);
  await approve(page, 'fork', true, /separate local FLOW fork/);
  assert.deepEqual(await mounted(page, old.module, 7), slot);
  await click(page, 'ab');
  await settled(page);
  await approve(page, 'adopt', false, /Switch 7, slot 0/);
  assert.deepEqual(await mounted(page, old.module, 7), slot);
  await approve(page, 'adopt', true, /Switch 7, slot 0/);
  const switched = await mounted(page, kindOf(code), 7);
  assert.equal(switched.id, slot.id);
  assert.deepEqual(switched.params, slot.params);
  assert.deepEqual(await controls(page, slot.id), settings);
  assert.equal((await run(page, 'get_module_source', target)).code, code);
  await page.evaluate(() => window.__wubl.undo());
  assert.deepEqual(await mounted(page, old.module, 7), slot);
  assert.deepEqual(await controls(page, slot.id), settings);
  assert.equal((await run(page, 'get_module_source', target)).code, historical);
}

async function reopen(browser, page, code, errors) {
  await page.evaluate(() => document.activeElement?.blur());
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('ControlOrMeta+Shift+s')]);
  assert.match(file.suggestedFilename(), /\.wubl\.zip$/);
  const copy = await start(browser, errors);
  try {
    await copy.locator('input[accept*=".zip"]').setInputFiles({
      name: file.suggestedFilename(), mimeType: 'application/zip', buffer: await readFile(await file.path()),
    });
    const restored = await mounted(copy, kindOf(code));
    assert.equal(restored.params.level, 0.73);
    const saved = await run(copy, 'get_module_source', selection);
    assert.equal(saved.code, code);
    assert.equal(saved.format, 'flow');
    await missingDocument(copy, code);
  } finally { await copy.close(); }
}

async function missingDocument(page, code) {
  // An offline song may reference a document that has not been installed in this profile.
  await page.evaluate(() => {
    const s = window.__wubl;
    s.track = 4;
    s.deviceSlot = 0;
    const hash = 'cc'.repeat(32);
    s.editTrack(4, track => ({
      ...track, instrument: { ...track.instrument, kind: 'flow:' + hash, pin: { protocol: 'flow', projection: 'iframe', hash } },
    }));
  });
  await click(page, 'source');
  assert.match(await page.locator('[data-bench] [role="alert"]').innerText(), /editable source/);
  assert.equal(await source(page).count(), 0);
  await page.evaluate(() => window.__wubl.undo());
  await mounted(page, kindOf(code));
  assert.equal(await source(page).inputValue(), code);
}

const root = process.env.WUBL_ROOT && resolve(process.env.WUBL_ROOT, 'apps/studio');
const server = await startPreview({ root, outDir: process.env.WUBL_DIST });
async function exercise(browser) {
  const errors = [];
  const page = await start(browser, errors);
  const original = await create(page);
  assert(await page.evaluate(() => window.__staticProof.muted), 'Audition must run with a muted destination');
  const changed = await revise(page, original);
  await agent(page, original.template);
  await fork(page, original.template);
  await reopen(browser, page, changed, errors);
  assert.deepEqual(errors, []);
  await page.close();
}

const engines = process.env.WUBL_V8_SNAPSHOTS ? 'chromium' : process.env.WUBL_ENGINES || 'chromium';
try {
  for (const name of engines.split(',').map(value => value.trim())) {
    const browser = await launchBrowser(name);
    try {
      await exercise(browser);
      console.log(name, browser.version(), 'completed offline authoring and recovery');
    } finally { await browser.close(); }
  }
} finally {
  await server.close();
}
