// Exercise the installed Studio only. No imports from a registry or guest SDK.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { launchBrowser } from './fixtures/static-probe.mjs';
import { cachedRequests } from './fixtures/cache-requests.mjs';
import { disconnectedReload, visitStudio } from './fixtures/flow-studio-browser.mjs';
import { arrange, checkRack, verifyAudio, verifyPlayback } from './fixtures/flow-studio-graph.mjs';

const frame = hash => ({ protocol: 'flow', projection: 'iframe', hash });
const compiled = hash => ({ protocol: 'flow', projection: 'wasm', hash });

// 7287ff31, 1468bd3f, 73fd8bb5 and 982f47e6. Only Brass changed between the first two.
const brass = [
  '8ac83340255ab5f0795745f8c4ee6882d72fe677e847a89a15dfcc26e862a940',
  'b8bdf82d50be9ec29488aa8726d407c246f3c815c9a0dbe7ce28a4cdaa971821',
  'f6f25ad6c048b430e5adc72e599b6a540e487311cff72775772feaaf29f85844',
  'e651792075277eac1aec7aca13f1b2a4a3d9546a93f23c408da6d48daa5f4219',
].map(frame);
const torus = frame('19be96dec75521d50aba0c179e5f4ad80763d2ace28d017ca5278ad02183f630');
const integratedTorus = frame('eeb0a111ae49f8f29b7a7d3f111d0abae00f91879540fe5b2362e234092f01a1');
const acid = [
  '5532740875f4ba3c9b694765f89410d5e38380d4bda02eeeae084fb14a555238',
  '118addba7cfe80d9860567b73652659cc24775cff1da99ca0722e14650af50be',
  '0e4a892b06d3771f46c71eb1137843e0cc8f3d25aff95b0096148b512ad6c3af',
].map(frame);
const effect = [
  '7cfc4c73b434cf1866a7fb59fa4f616426e7c03b8ceae1441bbfec06b7acf454',
  '2627c1944de47336df82be070a2954330b8ecb941ac4220d09013c05f9c2c456',
  '6a2fbe25a4f9425ad5f8881aad39ad2d1f482f3d776ebb3c0a5451fb67dd2a58',
].map(frame);
const vocoder = [
  '4fb7b904e9971cc23d8e03de9edc70e118a60509d2a3508654c64d2716ea24ce',
  '3f5803af05b309fbf3f188d3a1f8300107b0bb547297c621f730835ed6049747',
  'd030c5c6ac1702f0030e02612dcf1846651901340e9a63289f7f31e7b4b54958',
].map(frame);
const acidWasm = [
  '8a2b231c58701b1ef81cb995e887b541878365754e0dbaf99e7121401d4e5bbe',
  'd8120d56a19080278d98d90523d175aefa792caeec541d6dde77e0f228aa1d3f',
].map(compiled);
const effectWasm = [
  'ce78b7e10f29993aab5b24c556a953a4bfaab6f968ab8699e2094cd588e0e2f9',
  'f1771111c3ca29e1bd1b9c4d542723b5aeee2cbd884488b20b674589647c5e1e',
].map(compiled);
// Actual File > Export > Song file output. Keep the two sets of saved pins intact.
const savedRacks = [
  savedRack('draft-74a7b53c', '3b9838b019e1915e62e5ee34998b88809ff7a740206cfedf79db13c5c83b444f'),
  savedRack('native-284ed64b', '40075878e1c0be76c3ad3f1c4043903f165b3aa36b39629df4349273726ff85d'),
];
const historical = [...brass, ...acid, ...effect, ...vocoder, ...acidWasm, ...effectWasm, ...savedRacks.flatMap(r => r.snapshot.pins)];

function savedRack(file, expected) {
  const buffer = readFileSync(new URL(`./fixtures/${file}.wubl.json`, import.meta.url));
  assert.equal(createHash('sha256').update(buffer).digest('hex'), expected);
  const song = JSON.parse(buffer);
  const rack = slots(song);
  return { buffer, snapshot: { ids: rack.map(d => d.id), pins: rack.map(d => d.pin), name: song.name } };
}

function slots(song) {
  const [a, b] = song.tracks;
  return [a.instrument, a.effects[0], b.instrument];
}

async function open(page, original, name, pins) {
  const song = structuredClone(original);
  song.name = name;
  slots(song).forEach((ref, i) => { ref.pin = pins[i]; });
  await importSong(page, Buffer.from(JSON.stringify(song)), name);
}

async function importSong(page, buffer, name) {
  await page.locator('input[type=file][accept*=".zip"]').setInputFiles({
    name: 'reopen.wubl.json', mimeType: 'application/json', buffer,
  });
  await page.waitForFunction(expected => window.__wubl.project.name === expected, name);
}

async function exerciseTrials(page) {
  const cases = [...brass.map(pin => ['brass', pin]), ['torus', torus], ['torus', integratedTorus]];
  const result = await page.evaluate(async checks => {
    const s = window.__wubl;
    const trials = [];
    for (const [kind, pin] of checks) {
      const source = await s.moduleBytes(kind, pin);
      if (!source) throw new Error('Missing archived ' + kind + ' ' + pin.hash);
      const trial = await s.studio.probeSource(source, { exercise: kind === 'brass' });
      if (!trial.ok) throw new Error(kind + ' ' + pin.hash + ' ' + trial.reason);
      trials.push(trial.pin);
    }
    const [kind, pin] = checks[0];
    const original = await s.moduleBytes(kind, pin);
    const edited = await s.studio.probeSource({ ...original, html: original.html + ' ' });
    const signed = await s.moduleBytes(kind, { ...pin, eventId: '4'.repeat(64) });
    return { trials, edited: edited.ok, signed: !!signed };
  }, cases);
  assert.deepEqual(result, { trials: [...brass, torus, integratedTorus], edited: false, signed: false });
  return result.trials;
}

/** A genuine digest under the wrong identity must fail before a guest is created. */
async function refuseAlias(page, song) {
  const id = slots(song)[0].id;
  await open(page, song, 'Wrong kind', [vocoder[0], effect[0], vocoder[0]]);
  await page.waitForFunction(key => window.__wubl.studio.deviceInfo(key)?.status === 'stopped', id);
  const denied = await page.evaluate(key => {
    const s = window.__wubl;
    return { saved: s.project.tracks[0].instrument.pin, live: s.studio.devices.has(key),
      mounted: !!s.studio.frameOf(key), error: s.studio.deviceInfo(key).error };
  }, id);
  assert.deepEqual(denied.saved, vocoder[0]);
  assert.equal(denied.live, false);
  assert.equal(denied.mounted, false);
  assert.match(denied.error, /pin differs/);
}

/** Compare saved, running and independently rehashed bytes before checking the original PCM and WAV. */
export async function verifyHistory(page, snapshot) {
  const { ids, pins } = snapshot;
  await page.waitForFunction(({ ids, pins, name }) => {
    const s = window.__wubl;
    return s.project.name === name && ids.every((id, i) => {
      const info = s.studio.deviceInfo(id);
      return info?.pin?.hash === pins[i].hash && info.status === 'streaming';
    });
  }, snapshot);
  assert.deepEqual(await checkRack(page, pins.map(pin => pin.projection)), ids);
  const identities = await page.evaluate(ids => ids.map(id => {
    const { handle } = window.__wubl.studio.devices.get(id);
    return { hash: handle.hash, worker: !!handle.processingWorkerHash,
      interactive: handle.frame?.dataset.interactive === 'true' };
  }), ids);
  for (const [i, device] of identities.entries()) {
    assert.equal(device.hash, pins[i].hash);
    assert.equal(device.interactive, false);
    if (historical.some(pin => pin.hash === device.hash)) assert.equal(device.worker, false);
  }
  return verifyAudio(page);
}

/** The last complete mixed rack remains the active project for the disconnected or desktop restart. */
export async function exerciseHistory(page) {
  await arrange(page);
  const ids = await checkRack(page, ['iframe', 'iframe', 'iframe']);
  const song = await page.evaluate(() => JSON.parse(JSON.stringify(window.__wubl.project)));
  const current = slots(song).map(d => d.pin);
  assert.ok(await page.evaluate(id => window.__wubl.setProjection(id, 'wasm'), ids[1]));
  assert.deepEqual(await checkRack(page, ['iframe', 'wasm', 'iframe']), ids);
  const compiledInsert = await page.evaluate(id => window.__wubl.studio.deviceInfo(id).pin, ids[1]);
  assert.ok(!effectWasm.some(pin => pin.hash === compiledInsert.hash));
  const trials = await exerciseTrials(page);
  await refuseAlias(page, song);
  const routes = [
    [acid[0], effect[0], vocoder[0]],
    [acid[1], effectWasm[1], vocoder[0]],
    [acidWasm[1], effectWasm[0], vocoder[1]],
    [current[0], effect[2], vocoder[1]],
    [acid[2], current[1], current[2]],
    [acid[0], compiledInsert, vocoder[1]],
    [acidWasm[0], effect[1], vocoder[2]],
  ];
  const reports = [];
  for (const { buffer, snapshot } of savedRacks) {
    await importSong(page, buffer, snapshot.name);
    reports.push({ snapshot, audio: await verifyHistory(page, snapshot) });
  }
  for (const [index, pins] of routes.entries()) {
    const name = 'Archived rack ' + (index + 1);
    await open(page, song, name, pins);
    const snapshot = { ids, pins, name };
    const audio = await verifyHistory(page, snapshot);
    reports.push({ snapshot, audio });
  }
  await page.waitForFunction(() => window.__wubl.saveState === 'saved');
  return { trials, reports };
}

function historicalFiles(urls) {
  return [...urls].filter(url => url.includes('/assets/history-'));
}

async function disconnected(page, host) {
  assert.deepEqual(historicalFiles(host.served), [], 'History asset loaded at startup');
  const result = await exerciseHistory(page);
  const files = historicalFiles(host.served);
  for (const { hash } of historical) assert.ok(files.some(path => path.includes(hash)), 'Missing lazy archive ' + hash);
  // One registry and two sets of Torus pieces sharing their middle payload.
  assert.equal(files.length, historical.length + 6);
  const allowed = await disconnectedReload(page, host);
  const before = host.requests;
  const { snapshot, audio } = result.reports.at(-1);
  assert.deepEqual(await verifyHistory(page, snapshot), audio);
  const reload = await cachedRequests(page, allowed);
  await page.context().setOffline(true);
  await verifyPlayback(page);
  assert.equal(host.requests, before);
  const hits = await cachedRequests(page, allowed, reload);
  return { ...result, files: files.length, cached: historicalFiles(new Set(hits)).length, offlineRequests: host.requests - before };
}

export async function visitHistory(browser, base) {
  return visitStudio(browser, base, disconnected, { cache: true });
}

async function run() {
  const failures = [];
  for (const engine of (process.env.WUBL_ENGINES || 'chromium').split(',')) {
    const browser = await launchBrowser(engine.trim());
    try {
      for (const base of ['/', '/app/']) {
        try {
          const result = await visitHistory(browser, base);
          console.log(JSON.stringify({ engine, version: browser.version(), base, ...result }));
        } catch (cause) { failures.push(new Error(engine + ' at ' + base, { cause })); }
      }
    } finally { await browser.close(); }
  }
  if (failures.length) throw new AggregateError(failures, 'Historical Studio project failed');
}

if (import.meta.main) await run();
