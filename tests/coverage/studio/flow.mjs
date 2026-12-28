import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { installHostObserver, observeFlow, verifyGuest, verifyHostGuest } from '../../e2e/fixtures/flow.mjs';
import { swap16 } from '../../e2e/fixtures/legacy-module.mjs';
import { configure as tools, registration, run } from './monitor-bench.mjs';

export async function configure(page) {
  await tools(page);
  await page.addInitScript(observeFlow);
}

async function start(page, kind) {
  await page.waitForFunction(id => window.__wubl.devices.some(d => d.kind === id && d.status === 'streaming'), kind);
  return page.evaluate(id => {
    const d = window.__wubl.devices.find(d => d.kind === id && d.status === 'streaming');
    return { instance: d.instanceId, track: d.track + 1, chain: d.slot, marker: d.hello.transport };
  }, kind);
}

function fixture(html) {
  const hash = createHash('sha256').update(html).digest('hex');
  return { html, hash, address: 'sha256:' + hash, title: 'SWAP16 bench' };
}

// Twice at the same clock interval, with different stereo input. An old
// result cannot stand in for the one requested after resetting the effect.
async function checkPcm(page, source) {
  const driver = await page.evaluateHandle(src => window.__wubl.studio.benchDriver(src), source);
  try {
    const blocks = await driver.evaluate(async effect => {
      const results = [];
      for (const sign of [1, -1]) {
        await effect.reset();
        const input = Float32Array.from({ length: 1024 }, (_, i) => sign * (i + 1) / 32767);
        const { pcm } = await effect.render(0, 512, [], input);
        results.push(Array.from(pcm));
      }
      return results;
    });
    for (const [n, samples] of blocks.entries()) {
      // SWAP16 moves left to right and inverts right on the way to left.
      const sign = n === 0 ? 1 : -1;
      const expected = Float32Array.from({ length: 1024 }, (_, i) => sign * (i % 2 ? i : -i - 2) / 32767);
      assert.deepEqual(samples, Array.from(expected));
    }
    const instance = await page.locator('iframe[title="SWAP16 bench"]').getAttribute('data-instance');
    const counters = await verifyGuest(page, instance, 'legacy', driver);
    assert.deepEqual([counters.pulls, counters.results], [2, 2]);
    const received = await verifyHostGuest(page, instance, 'legacy', driver);
    assert.deepEqual(counters, { ...received, transfers: 2, detached: 2 });
  } finally {
    await driver.evaluate(effect => effect.close());
    await driver.dispose();
  }
}

async function checkReplies(page) {
  await installHostObserver(page);
  // Keep the original artifact, then exercise a guest that checks for INC before subscribing.
  await checkPcm(page, fixture(swap16));
  const guarded = swap16.replace('<script>', "<script>if ('inc' in window.napplet && Object.prototype.hasOwnProperty.call(window.napplet, 'inc'))");
  assert.notEqual(guarded, swap16);
  await checkPcm(page, fixture(guarded));

  // Change only the timing or multiplicity of the reply in separate fixtures.
  const reply = /channel\.emit\(\{ type: 'block'.*\}\);/;
  assert.match(swap16, reply);
  const delayed = fixture(swap16.replace(reply, 'queueMicrotask(() => { $& });'));
  const duplicate = fixture(swap16.replace(reply, '$& $&'));
  const probe = src => page.evaluate(source => window.__wubl.studio.probeSource(source), src);
  const valid = await probe(delayed);
  const invalid = await probe(duplicate);
  assert.deepEqual({
    async: valid.ok || valid.reason, duplicate: invalid.ok || invalid.reason,
  }, { async: true, duplicate: 'fault: Unexpected or duplicate block' });
  assert.equal(valid.hash, delayed.hash);
  assert.equal(valid.hello.transport, 'legacy');
  assert.equal(invalid.hello.transport, 'legacy');
  await checkPcm(page, delayed);
  // The Workbench allows ten seconds for each block, including after a
  // reset. Make both replies cross the live playback deadline.
  await checkPcm(page, fixture(swap16.replace(reply, 'setTimeout(() => { $& }, 6000);')));
}

// Exercise the published SDK-era API on the same host as a new bundled
// processor. The agent may offer an upgrade but cannot alter the artifact.
export async function exercise(page) {
  await registration(page, true);
  const loaded = await page.evaluate(async html => {
    const s = window.__wubl;
    s.addTrack({ name: 'Compatibility', at: s.project.tracks.length });
    s.addDevice('keys', s.track);
    return s.loadBytes(html, { title: 'SWAP16', track: s.track });
  }, swap16);
  assert.ok(loaded.ok, loaded.reason);
  assert.equal(loaded.kind, 'sha256:' + createHash('sha256').update(swap16).digest('hex'));
  const old = await start(page, loaded.kind);
  // The effect and its source mount independently. Keep the note held until
  // both guests have actually replied to a pull on the connected chain.
  await page.waitForFunction(track => window.__wubl.devices.some(d =>
    d.track === track && d.slot === 0 && d.kind === 'keys' && d.status === 'streaming'), old.track - 1);
  const live = await page.evaluate(({ track }) => {
    const s = window.__wubl;
    s.track = track - 1;
    s.noteOn(60, 110 / 127);
    return s.project.tracks[s.track].instrument.id;
  }, old);
  assert.equal(old.marker, 'legacy');
  await verifyGuest(page, old.instance, 'legacy');
  await verifyGuest(page, live, 'flow');
  await page.evaluate(() => window.__wubl.noteOff(60));

  const args = { track: old.track, chain: old.chain };
  const identity = await page.evaluate(() => JSON.stringify(window.__wubl.project));
  const module = await run(page, 'describe_module', args);
  assert.equal(module.module, loaded.kind);
  assert.equal(module.transport, 'legacy');
  assert.match(module.upgrade, /get_module_source.*explicit consent.*FLOW/);
  const current = await run(page, 'describe_module', { ...args, chain: 0 });
  assert.equal(current.upgrade, undefined);
  const session = await run(page, 'get_session', {});
  const track = session.tracks[old.track - 1];
  assert.equal(track.instrument.upgrade, undefined);
  assert.equal(track.effects[old.chain - 1].upgrade, module.upgrade);
  await checkReplies(page);
  assert.equal(await page.evaluate(() => JSON.stringify(window.__wubl.project)), identity);
}
