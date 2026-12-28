// The published checker bundles a host page at runtime. Cover that exact page
// in Chromium, including the restricted author path and both pinned projections.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { BUNDLED_DEVICE_PINS } from '../../apps/studio/src/generated/device-pins.ts';
import { BUNDLED_DEVICES } from '../../apps/studio/src/generated/devices.ts';
import { BUNDLED_WASM, BUNDLED_WASM_PINS } from '../../apps/studio/src/generated/wasm-devices.ts';
import { runConformance, runWubl } from '../../packages/conformance/src/index.ts';

const gain = 'tests/tooling/fixtures/gain.html';
const browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
const artifacts = mkdtempSync(join(tmpdir(), 'wubl-cli-'));
const options = { browser, protocol: 'flow', budgetMs: 25 };

async function check(file, applicationPin, name, currentSdk) {
  const report = await runConformance(file, { ...options, applicationPin, currentSdk });
  assert.equal(report.ok, true, JSON.stringify(report.wubl.checks.filter(row => !row.ok)));
  assert.equal(report.protocol, 'flow');
  assert.equal(report.module.name, name);
  assert.equal(report.module.transport, 'flow');
  if (applicationPin) assert.equal(report.artifact.sha256, applicationPin);
}

async function refused() {
  const html = readFileSync(gain, 'utf8');
  const wasm = BUNDLED_WASM.acid.wasm;
  for (const protocol of ['FLOW', null]) {
    await assert.rejects(runWubl(html, { browser, protocol }), /Unsupported module binding/);
  }
  await assert.rejects(runConformance(gain, { browser, applicationPin: BUNDLED_DEVICE_PINS.acid }), /Application pins require FLOW/);
  await assert.rejects(runWubl(html, { ...options, applicationPin: BUNDLED_DEVICE_PINS.acid }), /pin mismatch/);
  await assert.rejects(runWubl(wasm, { browser }), /requires FLOW/);
  await assert.rejects(runConformance(join(artifacts, 'acid.wasm'), { browser }), /requires FLOW/);
  const unexpected = [
    [{ type: 'fault', message: 'refused configuration' }, /refused configuration/],
    [{ type: 'state', id: 'early', state: {} }, /Unexpected response state/],
    [{ type: 'motion', enabled: true }, /Unexpected presentation/],
    [{
      type: 'hello', protocol: '0.6.0', transport: 'flow', name: 'Other', role: 'effect',
      params: [], pages: [], encodings: ['f32'],
    }, /identity changed/],
  ];
  for (const [message, reason] of unexpected) {
    const invalid = html.replace("{ type: 'ready' }", JSON.stringify(message));
    await assert.rejects(runWubl(invalid, options), reason);
  }
  const silent = html.replace("event.type === 'configure'", "event.type === 'other'");
  await assert.rejects(runWubl(silent, options), /Timed out waiting for ready/);
}

try {
  await check(gain, undefined, 'Inline gain');
  const historical = await runConformance('tests/tooling/fixtures/handwritten.html', {
    browser, budgetMs: 25, upstream: false,
  });
  assert.ok(historical.ok);
  assert.equal(historical.protocol, 'napplet');
  assert.equal(historical.module.transport, 'legacy');
  for (const id of ['acid', 'sampler', 'bow']) {
    const file = join(artifacts, id + '.html');
    writeFileSync(file, BUNDLED_DEVICES.find(device => device.id === id).html);
    await check(file, BUNDLED_DEVICE_PINS[id], id, id !== 'acid');
  }
  for (const [id, pin] of Object.entries(BUNDLED_WASM_PINS)) {
    const file = join(artifacts, id + '.wasm');
    writeFileSync(file, BUNDLED_WASM[id].wasm);
    await check(file, pin, id);
  }
  await refused();
  assert.equal(browser.contexts().length, 0, 'Leaked a checker page');
} finally {
  rmSync(artifacts, { recursive: true, force: true });
  await browser.close();
}
