// After pnpm build, run node tests/e2e/flow-studio.mjs.
// WUBL_ENGINES=chromium selects a single browser. Default runs all six static mounts.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launchBrowser } from './fixtures/static-probe.mjs';
import { disconnectedReload, visitStudio, wake } from './fixtures/flow-studio-browser.mjs';
import { cachedRequests } from './fixtures/cache-requests.mjs';
import {
  arrange, checkRack, freezeReceiver, freezeSender, recordNote, verifyAudio,
  verifyPlayback, verifyRouting, verifySender, verifyTiming,
} from './fixtures/flow-studio-graph.mjs';

const engines = process.env.WUBL_ENGINES || 'chromium,firefox,webkit';
const bases = process.env.WUBL_V8_SNAPSHOTS ? ['/'] : ['/', '/app/'];
// One slot changes per edit. The third slot is the sidechain receiver.
const paths = [
  ['iframe', 'iframe', 'iframe'],
  ['iframe', 'wasm', 'iframe'],
  ['wasm', 'wasm', 'iframe'],
  ['wasm', 'iframe', 'iframe'],
];

async function chooseEngine(page, slot, current, target) {
  await page.locator('section.chain [data-drop-chain="0:' + slot + '"]').click({ button: 'right' });
  const row = page.locator('[data-context-menu]').getByRole('group', { name: 'Engine' });
  const mode = projection => row.getByRole('menuitemradio', { name: projection === 'wasm' ? 'WASM' : 'HTML', exact: true });
  for (const choice of ['iframe', 'wasm']) {
    assert.equal(await mode(choice).getAttribute('aria-checked'), String(current === choice));
  }
  await mode(target).click();
}

/** Repeated selection is an identity operation. An edit during preflight supersedes a pending choice. */
async function verifyPreflight(page) {
  const result = await page.evaluate(async () => {
    const s = window.__wubl;
    const { id } = s.project.tracks[0].instrument;
    const before = s.studio.deviceInfo(id);
    const history = s.undoCount;
    const same = await s.setProjection(id, 'iframe');
    const stable = s.studio.deviceInfo(id) === before && s.undoCount === history;
    const pending = s.setProjection(id, 'wasm');
    s.setParam(id, 'tune', 1);
    const changed = await pending;
    const tune = s.project.tracks[0].instrument.params.tune;
    s.undo();
    return { same, stable, changed, tune };
  });
  assert.deepEqual(result, { same: true, stable: true, changed: false, tune: 1 });
}

async function verifyHistory(page, ids) {
  await page.keyboard.press('ControlOrMeta+z');
  assert.deepEqual(await checkRack(page, paths[0]), ids);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  assert.deepEqual(await checkRack(page, paths[1]), ids);
}

/** Cancel with blocks in flight, then require a fresh bit-exact render and working transport. */
async function interrupt(page) {
  const result = await page.evaluate(async () => {
    const s = window.__wubl;
    try {
      await s.studio.exportWav({ endTick: 3840 }, 0, progress => {
        if (progress > 0 && progress < 1) s.cancelRender();
      });
      return 'unexpected file';
    } catch (e) {
      const { error, stage, retryable } = e.diagnostic;
      return { error, stage, retryable, pending: s.studio.cancelRender() };
    }
  });
  assert.deepEqual(result, { error: 'cancelled', stage: 'rendering', retryable: true, pending: false });
}

async function exerciseGraph(page) {
  await arrange(page);
  const ids = await checkRack(page, paths[0]);
  await verifyPreflight(page);
  const verified = [];
  let audio, scene;
  for (const [i, expected] of paths.entries()) {
    const previous = paths[i - 1];
    if (previous) {
      const slot = expected.findIndex((engine, index) => engine !== previous[index]);
      await chooseEngine(page, slot, previous[slot], expected[slot]);
    }
    assert.deepEqual(await checkRack(page, expected), ids);
    if (i === 1) await verifyHistory(page, ids);
    if (i === 3) await interrupt(page);
    await verifyPlayback(page);
    audio = await verifyAudio(page);
    scene = await verifyTiming(page);
    verified.push(expected.slice(0, 2).join(' → '));
  }
  await verifyRouting(page);
  await freezeReceiver(page);
  assert.deepEqual(await checkRack(page, paths.at(-1)), ids);
  const sender = await freezeSender(page);
  verifySender(sender);
  assert.deepEqual(await checkRack(page, paths.at(-1)), ids);
  return { ids, verified, audio, scene, vocoderWithFrozenSource: sender.during.vocoder };
}

async function save(page) {
  await page.waitForFunction(() => window.__wubl.saveState === 'saved');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.keyboard.press('ControlOrMeta+Shift+s'),
  ]);
  assert.match(file.suggestedFilename(), /\.wubl\.json$/);
  return JSON.parse(await readFile(await file.path(), 'utf8'));
}

async function open(page, song) {
  await page.locator('input[type=file][accept*=".zip"]').setInputFiles({
    name: 'fixture.wubl.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)),
  });
  await page.waitForFunction(name => window.__wubl.project.name === name, song.name);
}

async function confirmSong(page, expected, ids) {
  assert.deepEqual(await checkRack(page, paths.at(-1)), ids);
  const song = await page.evaluate(() => window.__wubl.project);
  assert.deepEqual(song.tracks, expected.tracks);
  assert.deepEqual(song.arrangement, expected.arrangement);
  await verifyAudio(page);
}

async function legacy(page, song, ids) {
  // #196 files have the same slots and no pin fields. Preserve their original
  // protocol through load and re-save until a user explicitly picks an engine.
  const historical = JSON.parse(JSON.stringify(song, (k, v) => k === 'pin' ? undefined : v));
  historical.name = 'Before FLOW';
  await open(page, historical);
  assert.deepEqual(await checkRack(page, [null, null, null]), ids);
  await verifyAudio(page);
  assert.deepEqual((await save(page)).tracks, historical.tracks);
  await page.evaluate(() => window.__wubl.usePreset('MIX'));
  await chooseEngine(page, 0, null, 'wasm');
  assert.deepEqual(await checkRack(page, ['wasm', null, null]), ids);
  await verifyAudio(page);
}

async function wrongHash(page, song) {
  const broken = structuredClone(song);
  broken.name = 'Mismatched implementation';
  const { id, pin } = broken.tracks[0].instrument;
  pin.hash = '0'.repeat(64);
  await open(page, broken);
  await page.waitForFunction(id => {
    const { devices } = window.__wubl;
    return devices.length === 3 && devices.every(d => d.status === (d.instanceId === id ? 'stopped' : 'streaming'));
  }, id);
  const state = await page.evaluate(id => {
    const s = window.__wubl;
    return {
      saved: s.project.tracks[0].instrument.pin, reason: s.studio.deviceInfo(id).error,
      mounted: !!s.studio.frameOf(id), others: s.devices.filter(d => d.instanceId !== id).map(d => d.status),
    };
  }, id);
  assert.deepEqual(state.saved, pin);
  assert.match(state.reason, /pin differs/);
  assert.equal(state.mounted, false);
  assert.deepEqual(state.others, ['streaming', 'streaming']);
}

async function roundTrip(page, ids) {
  const song = await save(page);
  // The download compacts unused scene rows. Compare editor state to editor
  // state so all slot allocations, notes and automation must survive a reopen.
  const editor = await page.evaluate(() => window.__wubl.project);
  await page.reload();
  await wake(page);
  await confirmSong(page, editor, ids);
  await legacy(page, song, ids);
  await wrongHash(page, song);
  // Reopen from the original download. Keep the same slot ids, recover from
  // the failed mount, and verify that stale responses cannot alter the mix.
  await open(page, song);
  await confirmSong(page, editor, ids);
  await page.waitForFunction(() => window.__wubl.saveState === 'saved');
  return editor;
}

async function journey(page, host) {
  const { ids, ...verified } = await exerciseGraph(page);
  const editor = await roundTrip(page, ids);
  const allowed = await disconnectedReload(page, host);
  const before = host.requests;
  await confirmSong(page, editor, ids);
  // WebKit can defer local asset reads until playback. Every request must
  // succeed from the fixed cache, including those after the song is ready.
  const reload = await cachedRequests(page, allowed);
  await page.context().setOffline(true);
  await verifyAudio(page);
  await verifyPlayback(page);
  const recordedFrames = await recordNote(page);
  const offlineRequests = host.requests - before;
  assert.equal(offlineRequests, 0);
  const hits = await cachedRequests(page, allowed, reload);
  const localFiles = new Set(hits).size;
  const lateReads = hits.slice(reload.length).map(url => new URL(url).pathname);
  return { ...verified, playback: 'muted AudioWorklet', recordedFrames, localFiles, lateReads, offlineRequests };
}

const failures = [];
for (const engine of engines.split(',').map(name => name.trim())) {
  const browser = await launchBrowser(engine);
  try {
    for (const base of bases) {
      try {
        const report = await visitStudio(browser, base, journey, { cache: true });
        console.log(JSON.stringify({ engine, version: browser.version(), base, ...report }));
      }
      catch (cause) { failures.push(new Error(engine + ' at ' + base, { cause })); }
    }
  } finally { await browser.close(); }
}
if (failures.length) throw new AggregateError(failures, 'Studio FLOW integration failed');
