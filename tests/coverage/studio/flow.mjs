import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { observeFlow, verifyGuest } from '../../e2e/fixtures/flow.mjs';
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

// Exercise the published SDK-era API on the same host as a new bundled
// processor. The agent may offer an upgrade but cannot alter the artifact.
export async function exercise(page) {
  await registration(page, true);
  const loaded = await page.evaluate(async html => {
    const s = window.__wubl;
    s.addTrack({ name: 'Compatibility', at: s.project.tracks.length });
    s.addDevice('keys', s.track);
    s.noteOn(60, 110);
    return s.loadBytes(html, { title: 'SWAP16', track: s.track });
  }, swap16);
  assert.ok(loaded.ok, loaded.reason);
  assert.equal(loaded.kind, 'sha256:' + createHash('sha256').update(swap16).digest('hex'));
  const old = await start(page, loaded.kind);
  const live = await page.evaluate(({ track }) => {
    const s = window.__wubl;
    const id = s.project.tracks[track - 1].instrument.id;
    s.noteOff(60);
    return id;
  }, old);
  assert.equal(old.marker, 'legacy');
  await verifyGuest(page, old.instance, 'legacy');
  await verifyGuest(page, live, 'flow');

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
  assert.equal(await page.evaluate(() => JSON.stringify(window.__wubl.project)), identity);
}
