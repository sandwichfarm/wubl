// Run from the Wubl root after building the release whose guest hashes the song pins.
// This opens a fresh profile and exercises the normal file import. No soundcard is used.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../apps/desktop/test/session.mjs';
import { launchBrowser } from '../../e2e/fixtures/static-probe.mjs';
import { visitStudio, wake } from '../../e2e/fixtures/flow-studio-browser.mjs';
import { checkRack, verifyAudio, verifyTiming } from '../../e2e/fixtures/flow-studio-graph.mjs';

const example = process.argv.includes('--historical') ? 'archived' : 'acid-vocoder';
const file = fileURLToPath(new URL('../../../docs/performance/flow/' + example + '.wubl.json', import.meta.url));
const data = await readFile(file);
const digest = createHash('sha256').update(data).digest('hex');
const song = JSON.parse(data);
const [source, receiver] = song.tracks;
const slots = [source.instrument, source.effects[0], receiver.instrument];
const pins = ['wasm', 'iframe', 'iframe'];
const ids = slots.map(slot => slot.id);
assert.equal(song.format, 'wubl.project/1');
assert.deepEqual(slots.map(slot => slot.kind), ['acid', 'fx-saturate', 'op1-vocoder']);
assert.deepEqual(slots.map(slot => slot.pin.projection), pins);
assert.ok(slots.every(slot => slot.pin.protocol === 'flow'));

async function compare(page, projections, pcm) {
  assert.deepEqual(await checkRack(page, projections), ids);
  assert.deepEqual(await verifyAudio(page), pcm);
}

async function inspect(page, engine, version) {
  await page.locator('input[type=file][accept*=".zip"]').setInputFiles(file);
  await page.waitForFunction(name => window.__wubl.project.name === name, song.name);
  assert.deepEqual(await checkRack(page, pins), ids);
  const pcm = await verifyAudio(page);
  const timing = await verifyTiming(page);
  await page.waitForFunction(() => window.__wubl.saveState === 'saved');
  const stored = await page.evaluate(() => {
    const [a, b] = window.__wubl.project.tracks;
    return [a.instrument.pin, a.effects[0].pin, b.instrument.pin];
  });
  assert.deepEqual(stored, slots.map(slot => slot.pin));
  if (engine !== 'desktop') {
    await page.reload();
    await wake(page);
    await page.waitForFunction(name => window.__wubl.project.name === name, song.name);
    await compare(page, pins, pcm);
  }
  assert.equal(await page.evaluate(id => window.__wubl.setProjection(id, 'wasm'), ids[1]), true);
  await compare(page, ['wasm', 'wasm', 'iframe'], pcm);
  await page.evaluate(() => window.__wubl.undo());
  await compare(page, pins, pcm);
  const restored = await page.evaluate(() => {
    const [source, receiver] = window.__wubl.project.tracks;
    return [source.instrument.pin, source.effects[0].pin, receiver.instrument.pin];
  });
  assert.deepEqual(restored, stored);
  return { engine, version, digest, bytes: data.length, stored, pcm, timing };
}

async function desktop() {
  const session = await launch('desktop', { simulated: true });
  try {
    const result = await inspect(session.page, 'desktop', session.version);
    assert.deepEqual(session.errors, []);
    return result;
  } finally { await session.close(); }
}

async function web(engine) {
  const browser = await launchBrowser(engine);
  try {
    const base = process.env.WUBL_DIST ? '/app/' : '/';
    return await visitStudio(browser, base, page => inspect(page, engine, browser.version()));
  } finally { await browser.close(); }
}

if (process.env.TARGET === 'desktop') {
  console.log(JSON.stringify(await desktop()));
} else {
  for (const engine of ['chromium', 'firefox', 'webkit']) {
    console.log(JSON.stringify(await web(engine)));
  }
}
