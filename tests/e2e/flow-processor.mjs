/** Exercise the shipped placement rule in the actual Studio build. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { reviewedEffect } from '@wubl/host/build';
import { builtins } from '../../scripts/device-registry.ts';
import { prepareChains } from '../bench/standalone/chains.mjs';
import { launchBrowser } from './fixtures/static-probe.mjs';
import { visitStudio } from './fixtures/flow-studio-browser.mjs';
import { awaitProcessorReadiness } from './fixtures/processor-readiness.mjs';

// The reference scene repeats its pitch pattern every five tracks. Each
// selected effect and its counterpart get the same sample-accurate score.
const workers = [0, 8, 16, 24];
const pairs = workers.map(track => [track, track + 5]);

const digest = value => createHash('sha256').update(value).digest('hex');
const pins = Object.fromEntries(await Promise.all(builtins.map(async id => {
  const file = new URL('../../devices/' + id + '/dist/device.html', import.meta.url);
  return [id, digest(await readFile(file))];
})));
assert.equal(new Set(Object.values(pins)).size, builtins.length);

async function checkStudioGrants(page) {
  const file = new URL('../../packages/device/README.md', import.meta.url);
  const guide = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
  const html = guide.split('```html\n')[1].split('```')[0];
  const hash = digest(html);
  const probe = await page.evaluate(async ({ html, hash }) => {
    const s = window.__wubl;
    const current = await s.moduleBytes('fx-saturate', s.builtinPin('fx-saturate', 'iframe'));
    for (const tag of [{ fromCopy: true }, { dTag: 'fork' }, { eventId: 'a'.repeat(64) }]) {
      const trial = await s.studio.probeSource({ ...current, ...tag });
      if (trial.ok || !trial.reason.includes('device pin mismatch')) throw new Error('Unverified source identity');
    }
    // A copy of the active bundle is subject to the same restricted parser as
    // any other local document. The inert README example should run normally.
    const copy = await s.studio.probeSource({ ...current, address: 'flow:' + current.hash });
    if (copy.ok || !copy.reason.includes('Invalid FLOW document')) throw new Error('Copied bundle escaped admission');
    return s.studio.probeSource({
      address: 'flow:' + hash, protocol: 'flow', projection: 'iframe', title: 'Half', html, hash,
    }, { exercise: true });
  }, { html, hash });
  assert(probe.ok, probe.reason);
  assert.deepEqual(probe.pin, { protocol: 'flow', projection: 'iframe', hash });
  assert.equal(probe.hello.name, 'Half');
  assert.equal(probe.hello.role, 'effect');
  assert(probe.peak > 0.24999 && probe.peak <= 0.25);
  return { hash, peak: probe.peak };
}

// In the page, compare each independently built HTML file to Studio's pin and
// actual Workbench source. A scheduler request alone must never authorize it.
async function checkRefusals({ documents, capped }) {
  const s = window.__wubl;
  const host = s.studio.host;
  const encoder = new TextEncoder();
  const refusals = [];
  const frames = () => document.querySelectorAll('iframe[data-instance]').length;
  const before = frames();
  for (const [title, hash] of Object.entries(documents)) {
    const pin = s.builtinPin(title, 'iframe');
    const src = await s.moduleBytes(title, pin);
    if (pin?.hash !== hash || src?.hash !== hash || !src.html) throw new Error('Unmatched pin for ' + title);
    const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(src.html));
    const actual = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
    if (actual !== hash) throw new Error('Unmatched document for ' + title);

    async function refuse(expected, options = {}, html = src.html) {
      let handle;
      try {
        handle = await host.mount('denied-' + title, html, {
          title, protocol: 'flow', placement: 'worker', hash, applicationPin: hash, ...options,
        });
      } catch (error) {
        if (!error.message.includes(expected)) throw error;
        refusals.push(expected);
        return;
      }
      handle.close();
      throw new Error('Accepted disallowed worker for ' + title);
    }
    if (capped) await refuse('admission budget exceeded');
    else if (title !== 'fx-saturate') await refuse('ineligible processor placement');
    else {
      await refuse('ineligible processor placement', { applicationPin: undefined });
      await refuse('ineligible processor placement', { interactive: true });
      await refuse('device pin mismatch', { applicationPin: documents.acid });
      await refuse('SHA-256 mismatch', {}, src.html + ' ');
    }
  }
  if (frames() !== before || host.pending.size) throw new Error('Failed admission leaked a frame or request');
  return refusals.length;
}

async function arrange(page) {
  await page.getByRole('button', { name: /^FILE/ }).click();
  await page.getByRole('menuitem', { name: /^New project/ }).click();
  await page.waitForFunction(() => window.__wubl.project.name === 'untitled' && !window.__wubl.devices.length);
  const example = await checkStudioGrants(page);
  const refused = await page.evaluate(checkRefusals, { documents: pins, capped: false });
  assert.equal(refused, builtins.length + 3);
  await page.evaluate(() => {
    const s = window.__wubl;
    s.usePreset('MIX');
    if (s.studio.placement.held.size) throw new Error('Processor from previous graph still present');
    if (s.studio.placement.minimum !== 32) throw new Error('Unexpected placement threshold');
  });
  await prepareChains(page, { arm: 'I', count: 64 });
  await awaitProcessorReadiness(page);
  return { pins: digest(JSON.stringify(pins)), documents: builtins.length, refused, example };
}

async function verifyPlacement(page, effect) {
  const rows = await page.evaluate(() => {
    const s = window.__wubl;
    return s.project.tracks.map(({ instrument, effects: [insert] }) => {
      const session = s.studio.devices.get(insert.id);
      const handle = session.handle;
      const frame = handle.frame;
      return {
        instrument: s.studio.devices.get(instrument.id).handle.processingWorkerHash,
        processor: handle.processingWorkerHash, pin: insert.pin, current: handle.hash,
        kind: handle.projection, sandbox: frame.sandbox.value, connected: frame.isConnected,
        hostControls: !session.info.hello.surface, ready: session.ready,
      };
    });
  });
  assert.equal(rows.length, 32);
  for (const [track, row] of rows.entries()) {
    assert.equal(row.instrument, undefined);
    assert.equal(row.processor, workers.includes(track) ? effect.digest : undefined, 'Wrong placement on ' + track);
    assert.deepEqual(row.pin, { protocol: 'flow', projection: 'iframe', hash: effect.documentPin });
    assert.equal(row.current, effect.documentPin);
    assert.equal(row.kind, 'iframe');
    assert.equal(row.sandbox, 'allow-scripts');
    assert(row.connected && row.hostControls && row.ready);
  }
}

async function readOutputs(page) {
  const capture = await page.evaluate(async pairs => {
    const s = window.__wubl;
    const taps = pairs.flat().map(n => ({ only: new Set([n]), tap: 'post-fx' }));
    const live = [...s.studio.devices.values()].map(({ handle }) => handle);
    const result = await s.studio.renderBuffers({ startTick: 0, endTick: 960 }, 0, taps);
    if (!live.every(handle => s.studio.devices.get(handle.instanceId)?.handle === handle)) {
      throw new Error('A processor was replaced during render');
    }
    const { frames, bodyFrames, sampleRate, pcm, skipped } = result;
    const hashes = [];
    for (const [i, block] of pcm.entries()) {
      if (block.length !== 2 * frames || !block.every(Number.isFinite) || !block.some(x => x !== 0)) {
        throw new Error('Invalid or silent lane ' + i);
      }
      if (i % 2 && !block.every((x, j) => Object.is(x, pcm[i - 1][j]))) {
        throw new Error('Worker PCM mismatch at track ' + pairs[(i - 1) / 2][0]);
      }
      const bytes = await crypto.subtle.digest('SHA-256', block);
      hashes.push(Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join(''));
    }
    return { frames, bodyFrames, sampleRate, skipped, hashes };
  }, pairs);
  assert.deepEqual([capture.frames, capture.bodyFrames, capture.sampleRate], [24000, 24000, 48000]);
  assert.deepEqual(capture.skipped, []);
  assert.equal(capture.hashes.length, 8);
  assert.equal(new Set(capture.hashes).size, 4);
  return capture.hashes;
}

async function editDrive(page, track) {
  await page.evaluate(track => window.__wubl.select({ track, module: 1, page: 0 }), track);
  const card = page.locator('section.chain [data-drop-chain="' + track + ':1"]');
  const drive = card.getByRole('slider', { name: 'DRIVE', exact: true });
  await drive.waitFor();
  const labels = await card.getByRole('slider').evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label')));
  assert.deepEqual(labels, ['TYPE', 'DRIVE', 'TONE', 'MIX']);
  assert.equal(Number(await drive.getAttribute('aria-valuenow')), 8);
  await drive.press('ArrowUp');
  await page.waitForFunction(() => window.__wubl.selectedTrack.effects[0].params.drive > 8);
  const edited = await page.evaluate(() => window.__wubl.selectedTrack.effects[0].params.drive);
  assert.equal(Number(await drive.getAttribute('aria-valuenow')), edited);
  return edited;
}

async function release(page) {
  const outstanding = await page.evaluate(async () => {
    const s = window.__wubl;
    const tracks = s.project.tracks.map(t => ({ ...t, instrument: null, effects: [] }));
    s.replaceProject({ ...s.project, tracks });
    await s.studio.syncDevices();
    return [s.studio.devices.size, s.studio.placement.held.size, document.querySelectorAll('iframe[data-instance]').length];
  });
  assert.deepEqual(outstanding, [0, 0, 0]);
}

async function verifyEdits(page) {
  const before = await readOutputs(page);
  const drive = await editDrive(page, 0);
  assert.equal(await editDrive(page, 5), drive);
  const after = await readOutputs(page);
  assert.notEqual(after[0], before[0]);
  assert.deepEqual(after.slice(2), before.slice(2));
  return { before, after, drive };
}

const effect = await reviewedEffect();
assert.match(effect.documentPin, /^[a-f0-9]{64}$/);
assert.equal(effect.documentPin, pins['fx-saturate']);
assert.equal(effect.digest, digest(effect.source));
assert.equal(effect.digest, effect.applicationPin);
export const processorEngines = (process.env.WUBL_ENGINES || 'chromium,firefox,webkit').split(',').map(s => s.trim());

// Each check gets the same cold startup. An export flushes the live graph
// and would hide a playback failure immediately after admission.
export async function checkProcessorScene(name, check) {
  const browser = await launchBrowser(name);
  try {
    const result = await visitStudio(browser, '/', async page => {
      const census = await arrange(page);
      await verifyPlacement(page, effect);
      const documents = { 'fx-saturate': effect.documentPin };
      assert.equal(await page.evaluate(checkRefusals, { documents, capped: true }), 1);
      const checked = await check(page);
      await verifyPlacement(page, effect);
      await page[Symbol.for('wubl.coverage.sample')]?.();
      await release(page);
      return { census, ...checked };
    });
    console.log(JSON.stringify({ engine: name, version: browser.version(), workers, digest: effect.digest, ...result }));
  } finally { await browser.close(); }
}

if (import.meta.main) {
  for (const name of processorEngines) await checkProcessorScene(name, verifyEdits);
}
