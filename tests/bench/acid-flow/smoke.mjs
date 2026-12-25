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
await withStudio({ dist, workDir, signal: AbortSignal.timeout(90000) }, async session => {
  const sources = await freshProfile(session, async page => {
    const sources = await inspect(page);
    const pins = guests.map(guest => sources[guest.kind].pin);
    verifyParity(await page.evaluate(workbench, { pins, events, config, compare: true }));
    return sources;
  });
  const hashes = [];
  for (const { arm, kind, projection } of guests) {
    await freshProfile(session, async page => {
      await arrange(page, [projection]);
      const proof = await layoutProof(page, { arm, count: 1, fixture: 'acid' });
      assert.deepEqual(proof.placements[0].mounted, sources[kind].pin);
      assert.equal(proof.outputRate, config.sampleRate);
      assert.equal(proof.outputChannels, 2);
      hashes.push(proof.semanticLayoutHash);
    });
  }
  assert.equal(hashes[0], hashes[1], 'The two projections mounted different scenes');

  // A mixed scene is deliberately outside the two single-projection benchmark arms.
  await freshProfile(session, async page => {
    await arrange(page, guests.map(g => g.projection));
    const mounted = await page.evaluate(() => {
      const s = window.__wubl;
      return s.project.tracks.slice(0, 2).map(t => s.studio.devices.get(t.instrument.id).handle.hash);
    });
    assert.deepEqual(mounted, guests.map(g => sources[g.kind].sha256));
    const live = await page.evaluate(liveWindow, { count: guests.length, config, measure: false });
    assert.equal(live.liveMs, null);
    assert(cleanLive(live), 'Mixed Acid playback was interrupted or degraded');
    const rendered = await page.evaluate(exportScene, { ...config, measure: false });
    assert.equal(rendered.exportMs, null);
  });
});
