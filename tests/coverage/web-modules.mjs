// A non-timing counterpart to the CPU-sensitive Workbench and instrument journeys.
// Run by the coverage harness in a disposable copy with a muted Chromium instance.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { previewOrigin, startPreview } from '../../apps/studio/test/preview.mjs';
import { FUZZSAW, FUZZSAW_FIXES, SOFTLP } from '../e2e/fixtures/modules.mjs';
import { exerciseControls } from './web-controls.mjs';
import { observeFlow, verifyGuest } from '../e2e/fixtures/flow.mjs';

async function bundledEffect(page) {
  await page.evaluate(() => {
    const state = window.__wubl;
    state.track = 1;
    state.deviceSlot = 1;
    state.setLayout(layout => ({ ...layout, right: { open: true, view: 'bench' } }));
  });
  await page.locator('[data-bench-test]').click();
  await page.locator('[data-bench-verdict]').waitFor({ timeout: 60000 });
  const checks = await page.evaluate(() => window.__wubl.bench.test.checks.map(check => check.id));
  for (const id of ['silence', 'dc', 'dry', 'determinism']) assert(checks.includes(id), 'Missing check ' + id);
}

async function connectAgent(page) {
  await page.evaluate(() => {
    const state = window.__wubl;
    state.setAgentMode('autopilot');
    state.setLayout(layout => ({ ...layout, right: { open: true, view: 'agent' } }));
  });
  await page.locator('[data-agent] details.set summary', { hasText: 'CONNECT AN AGENT' }).click();
  await page.locator('[data-webmcp-on]').click();
  await page.waitForFunction(() => window.coverageTools.has('wubl_test_module'));
  return async (name, args) => JSON.parse(await page.evaluate(
    ([id, input]) => window.coverageTools.get('wubl_' + id).execute(input), [name, args]));
}

async function testDraft(run) {
  const draft = { code: SOFTLP, name: 'SOFTLP', checks: ['response', 'dry'], params: { cutoff: 2000 } };
  const expect = [{ hz: [12000, 16000], max_db: -6 }];
  const result = await run('test_module', { ...draft, all: true, expect, attach: ['response'] });
  assert.equal(result.module, 'draft');
  assert.equal(result.verdict, 'pass', result.summary);
  assert(result.response.length > 0);
  const invalid = await run('test_module', { ...draft, expect: [{ hz: [20] }] });
  assert.match(invalid.error, /expect 1/);
}

async function patchInstrument(run) {
  const original = await run('create_module', { name: 'FUZZSAW', code: FUZZSAW, track: 5 });
  assert.equal(original.ok, true, original.error);
  const target = { module: original.module };
  const invalid = await run('patch_module', { ...target, edits: [{ old_text: 'missing phrase', new_text: '' }] });
  assert.match(invalid.error, /occurs 0 times/);
  const before = await run('get_module_source', target);
  assert.equal(before.code, FUZZSAW);
  assert.equal(before.latest, 1);
  const issues = ['aliasing', 'clicks', 'dc'];
  const report = await run('test_module', { ...target, checks: issues, attach: ['spectrum'] });
  assert.deepEqual(report.checks.filter(row => row.status === 'fail').map(row => row.check).sort(), issues);
  const edit = await run('patch_module', { ...target, edits: FUZZSAW_FIXES, note: 'Repair the failing checks' });
  assert.equal(edit.version, 2, edit.error);
  assert.equal(edit.swapped, 1);
  for (const id of issues) assert(edit.changed.includes(id + ': fail → pass'));
  const history = await run('get_module_source', { module: edit.module, version: 1, from_line: 1, to_line: 2 });
  assert.equal(history.code, FUZZSAW.split('\n').slice(0, 2).join('\n'));
  return edit.module;
}

async function analyseVersions(run, module) {
  const profile = await run('profile_module', { module, reps: 1 });
  assert.equal(profile.measured_in_module, true, profile.error);
  assert(profile.rows.length >= 5);
  const analysis = await run('analyse_module', { module, notes: [57], hold_s: 0.6, attach: ['spectrum', 'waveform'] });
  assert(Math.abs(analysis.pitch.cents) < 3);
  assert.equal(analysis.harmonics.levels_db.length, 8);
  const same = await run('compare_modules', { module, version_b: 2 });
  assert.match(same.error, /same module/);
  const comparison = await run('compare_modules', { module, version: 1, version_b: 2, attach: ['audio'] });
  assert(Number.isFinite(comparison.matched_gain_db), comparison.error);
  assert(Number.isFinite(comparison.null_db));
  assert.match(comparison.a.module, /v1/);
  assert.match(comparison.b.module, /v2/);
}

async function editAndUndo(page, module, run) {
  await page.evaluate(() => {
    const state = window.__wubl;
    state.track = 4;
    state.deviceSlot = 0;
    state.setLayout(layout => ({ ...layout, right: { open: true, view: 'bench' } }));
  });
  await page.locator('[data-bench-source]').click();
  await page.waitForFunction(() => document.querySelector('[data-bench-code]')?.value.includes('level.next()'));
  const code = page.locator('[data-bench-code]');
  const text = await code.inputValue();
  assert(text.includes('release: 0.08'));
  const revision = text.replace('release: 0.08', 'release: 0.25');
  await code.fill(revision);
  await page.locator('[data-bench-apply]').click();
  await page.waitForFunction(() => window.__wubl.bench?.version === 3 && window.__wubl.bench.test);
  const edited = await page.evaluate(() => window.__wubl.selectedTrack.instrument.kind);
  assert.notEqual(edited, module);
  await page.locator('[data-bench-source]').click();
  assert.equal(await code.inputValue(), revision);
  await page.evaluate(() => window.__wubl.undo());
  await page.waitForFunction(kind => window.__wubl.devices.some(item =>
    item.kind === kind && item.status === 'streaming'), module);
  assert.equal(await page.evaluate(() => window.__wubl.selectedTrack.instrument.kind), module);
  const restored = await run('get_module_source', { track: 5, chain: 0 });
  assert.equal(restored.version, 2);
  assert.equal(restored.code, text);
  assert.equal(await code.inputValue(), text, 'Undo must refresh the mounted editor');
  await page.evaluate(() => window.__wubl.redo());
  await page.waitForFunction(kind => window.__wubl.devices.some(item =>
    item.kind === kind && item.status === 'streaming'), edited);
  assert.equal(await code.inputValue(), revision, 'Redo must restore the edited version');
  await page.evaluate(() => window.__wubl.undo());
  await page.waitForFunction(kind => window.__wubl.devices.some(item =>
    item.kind === kind && item.status === 'streaming'), module);
  assert.equal(await code.inputValue(), text);
  await page.evaluate(() => window.__wubl.setLayout(layout => ({ ...layout, right: { open: false, view: 'bench' } })));
  await page.locator('[data-bench]').waitFor({ state: 'detached' });
  await page.evaluate(() => window.__wubl.setLayout(layout => ({ ...layout, right: { open: true, view: 'bench' } })));
  await page.locator('[data-bench-source]').click();
  await page.waitForFunction(() => document.querySelector('[data-bench-code]')?.value.includes('FUZZSAW'));
  assert.equal(await code.inputValue(), text, 'Undo must restore the prior source in the editor');
  await page.locator('[data-bench-fork]').click();
  await page.waitForFunction(original => {
    const bench = window.__wubl.bench;
    return bench?.kind !== original && bench?.version === 1 && !bench.running;
  }, module);
  assert.match(await page.evaluate(() => window.__wubl.bench.versions[0].note), /forked from FUZZSAW v2/);
  assert.equal(await page.evaluate(() => window.__wubl.selectedTrack.instrument.kind), module);
}

// A melodic note can miss the drum map, and ordinary note-off does not
// clear an effect tail. Use the real Workbench to exercise both over FLOW.
async function clearTail(page, device) {
  const result = await page.evaluate(async ({ role, source }) => {
    const probe = await window.__wubl.studio.benchDriver(source);
    try {
      await probe.reset();
      const input = role === 'effect' ? new Float32Array(1024) : undefined;
      if (input) input[0] = input[1] = 1;
      const strike = input ? [] : [{ t: 0, kind: 'on', note: 36, vel: 1 }];
      const peaks = [];
      for (let b = 0; b < 18; b++) {
        const t = b * 512;
        const events = b === 0 ? strike : b === 16 ? [{ t, kind: 'panic' }] : [];
        const block = await probe.render(t, 512, events, input);
        input?.fill(0);
        peaks.push(Math.max(...block.pcm.map(Math.abs)));
      }
      return peaks;
    } finally { probe.close(); }
  }, device);
  assert.ok(result.slice(1, 16).some(peak => peak > 1e-5), 'Missing tail from ' + device.id);
  assert.deepEqual(result.slice(16), [0, 0], 'Tail after panic from ' + device.id);
}

async function mount(page, device) {
  console.log('Mounting', device.id);
  const instance = await page.evaluate(({ id, role }) => {
    const state = window.__wubl;
    state.track = 4;
    for (let count = state.selectedTrack.effects.length; count > 0; count--) state.removeDevice(4, 1);
    state.addDevice(id, 4);
    const track = state.selectedTrack;
    const slot = role === 'instrument' ? track.instrument : track.effects[0];
    if (slot?.kind !== id) throw Error('Could not place ' + id);
    return slot.id;
  }, device);
  await page.waitForFunction(id => {
    const item = window.__wubl.devices.find(entry => entry.instanceId === id);
    if (item?.status === 'stopped' || item?.status === 'failed') {
      throw Error('Failed to stream ' + item.kind + ' ' + JSON.stringify(item));
    }
    return item?.status === 'streaming';
  }, instance);
  const start = await page.evaluate(() => {
    window.__wubl.noteOn(60, 90 / 127);
    return window.__wubl.studio.audibleFrame;
  });
  await exerciseControls(page, device.id, instance);
  await page.waitForFunction(frame => window.__wubl.studio.audibleFrame >= frame + 9600, start);
  await page.evaluate(() => window.__wubl.noteOff(60));
  await verifyGuest(page, instance, 'flow');
  console.log('Streamed', device.id);
}

const devices = JSON.parse(readFileSync(new URL('./devices.json', import.meta.url), 'utf8'));
const server = await startPreview();
let browser;
try {
  browser = await chromium.launch({
    headless: true, args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  await page.addInitScript(observeFlow);
  await page.addInitScript(() => {
    if (window !== window.top) return;
    window.coverageTools = new Map();
    document.modelContext = {
      registerTool(tool, options) {
        window.coverageTools.set(tool.name, tool);
        options.signal.addEventListener('abort', () => window.coverageTools.delete(tool.name));
      },
    };
  });
  await page.goto(previewOrigin + '/?starter');
  await page.waitForFunction(() => window.__wubl?.devices.length === 7 &&
    window.__wubl.devices.every(item => item.status === 'streaming'));
  await bundledEffect(page);
  const run = await connectAgent(page);
  await testDraft(run);
  const module = await patchInstrument(run);
  await analyseVersions(run, module);
  await editAndUndo(page, module, run);
  for (const device of devices) {
    if (device.source) await clearTail(page, device);
    await mount(page, device);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await server.close();
}
