// Untimed integration check for a local build. Never creates benchmark evidence or enters the matrix.
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { layoutProof } from '../standalone/chains.mjs';
import { freshProfile, withStudio } from './browser.mjs';
import { config, events, guests } from './fixture.mjs';
import { cleanLive } from './report.mjs';
import { arrange, exportScene, liveWindow } from './scene.mjs';
import { inspect, verifyParity, workbench } from './workbench.mjs';

const dist = resolve(process.env.DIST ?? 'apps/studio/dist');
const workDir = process.env.TEST_RUN_DIR ?? tmpdir();
const arm = process.env.ARM ?? 'D';
assert.ok(['A','D','I'].includes(arm));
const controls = arm === 'A' ? [{ arm, kind:'acid', projection:null }] :
  guests.map(guest => arm === 'D' ? guest : { ...guest, arm:guest.arm === 'D' ? 'I' : 'W' });
await withStudio({ dist, workDir, signal: AbortSignal.timeout(90000) }, async session => {
  const sources = await freshProfile(session, async page => {
    const sources = await inspect(page, arm === 'A');
    const pins = arm === 'A' ? [null,null] : controls.map(guest => sources[guest.kind].pin);
    const incHash = arm === 'A' ? sources.acid.sha256 : undefined;
    verifyParity(await page.evaluate(workbench, { pins, events, config, compare:true, incHash }));
    return sources;
  });
  const hashes = [];
  for (const { arm, kind, projection } of controls) {
    await freshProfile(session, async page => {
      await arrange(page, [projection]);
      const proof = await layoutProof(page, { arm, count: 1, fixture: 'acid' });
      assert.deepEqual(proof.placements[0].mounted, sources[kind].pin);
      assert.equal(proof.placements[0].artifactHash, sources[kind].sha256);
      assert.equal(proof.outputRate, config.sampleRate);
      assert.equal(proof.outputChannels, 2);
      hashes.push(proof.semanticLayoutHash);
    });
  }
  assert.equal(new Set(hashes).size, 1, 'The projections mounted different scenes');

  // INC uses a single original Acid. FLOW also checks a two-projection scene.
  await freshProfile(session, async page => {
    await arrange(page, controls.map(g => g.projection));
    const mounted = await page.evaluate(n => {
      const s = window.__wubl;
      return s.project.tracks.slice(0, n).map(t => s.studio.devices.get(t.instrument.id).handle.hash);
    }, controls.length);
    assert.deepEqual(mounted, controls.map(g => sources[g.kind].sha256));
    const live = await page.evaluate(liveWindow, { count: controls.length, config, measure: false });
    assert.equal(live.liveMs, null);
    assert(cleanLive(live), 'Mixed Acid playback was interrupted or degraded');
    const rendered = await exportScene(page, { ...config, measure: false });
    assert.equal(rendered.exportMs, null);
  });
});
