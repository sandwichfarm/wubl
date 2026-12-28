import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { layoutProof } from '../standalone/chains.mjs';
import { freshProfile, withStudio } from './browser.mjs';
import { config, events } from './fixture.mjs';
import { exportScene, liveWindow, scene } from './scene.mjs';
import { inspect, workbench } from './workbench.mjs';
import { installFixture } from './test-studio.mjs';

async function browserFixture(t, run) {
  const workDir = mkdtempSync(join(tmpdir(), 'acid-browser-'));
  t.after(() => rmSync(workDir, { recursive: true, force: true }));
  const dist = join(workDir, 'dist');
  mkdirSync(dist);
  writeFileSync(join(dist, 'index.html'), '<link rel="icon" href="data:,"><script type="module" src="/app.js"></script>');
  writeFileSync(join(dist, 'app.js'), '(' + installFixture.toString() + ')()');
  return withStudio({ dist, workDir, signal: AbortSignal.timeout(60000) }, run);
}

test('browser probes use a fresh, muted profile and compare both pins before timing', async t => {
  await browserFixture(t, async session => {
    await freshProfile(session, async (page, build) => {
      assert.equal(build, '/app.js');
      await page.evaluate(() => { localStorage.setItem('test', 'set'); });
      const sources = await inspect(page);
      const pins = [sources.acid.pin, sources['acid-wasm'].pin];
      const input = { pins, events: events.slice(0, 3), config: { ...config, warm: 2, blocks: 3 }, compare: true };
      const parity = await page.evaluate(workbench, input);
      assert.match(parity.pcmSha256, /^[0-9a-f]{64}$/);
      assert.deepEqual(parity, { samples: 3072, peak: 0.25, maxError: 0, different: 0, rmsError: 0, pcmSha256: parity.pcmSha256 });
      await page.evaluate(() => { window.__wubl.studio.different = true; });
      assert.equal((await page.evaluate(workbench, input)).different, 3072);
      const measured = await page.evaluate(workbench, { ...input, compare: false });
      assert.equal(measured.rounds.length, 3);
      assert.deepEqual(await page.evaluate(() => {
        const { closed, resets } = window.__wubl.studio;
        return [closed, resets];
      }), [6, 12]);
    });
    await freshProfile(session, async page => {
      assert.equal(await page.evaluate(() => localStorage.getItem('test')), null);
    });
  });
});

test('the scene reads complete, unsuppressed meter intervals and verifies the second render', async t => {
  await browserFixture(t, session => freshProfile(session, async page => {
    const row = { arm: 'E', projection: 'wasm', count: 8 };
    await scene(page, row, layoutProof);
    assert.equal(row.stage, 'check');
    assert.equal(row.liveFrames, 192000);
    assert.equal(row.liveXruns, 8);
    assert.equal(row.minBlocks, 375);
    assert.equal(row.masked, false);
    assert.equal(row.exportPeak, 0.25);
    assert.equal(row.placements.length, 8);
    assert.equal(row.placements[0].mounted.projection, 'wasm');
    assert.notEqual(row.layoutHash, row.semanticLayoutHash);
    const mix = await page.evaluate(() => {
      const s = window.__wubl, t = s.project.tracks.at(-1);
      return [s.preset, t.volume, t.slots[0].notes[0].pitch, s.studio.renders];
    });
    assert.deepEqual(mix, ['MIX', -30, 43, 2]);
    await page.evaluate(() => { window.__wubl.studio.corrupt = true; });
    await assert.rejects(exportScene(page, config), /non-repeatable/);
    await assert.rejects(page.evaluate(liveWindow, { count: 7, config }), /Unexpected Studio/);
  }));
});

test('INC uses its native Workbench and the identical scene with no fabricated pin', async t => {
  await browserFixture(t, session => freshProfile(session, async page => {
    const sources = await inspect(page, true);
    assert.equal(sources.acid.pin, null);
    const input = {
      pins:[null,null], incHash:sources.acid.sha256, events:events.slice(0, 3),
      config:{ ...config, warm:2, blocks:3 }, compare:true,
    };
    const proof = await page.evaluate(workbench, input);
    assert.equal(proof.different, 0);
    await assert.rejects(page.evaluate(workbench, { ...input, incHash:'wrong' }), /source changed/);
    const row = { arm:'A', count:1, projection:'iframe' };
    const phases = [];
    await scene(page, row, layoutProof, phase => phases.push(phase));
    assert.deepEqual(phases, ['admitted','live-start','live-end','export-1-start',
      'export-1-end','export-2-start','export-2-end']);
    assert.equal(row.layoutHash, row.semanticLayoutHash);
    assert.equal(row.placements[0].pin, null);
    assert.equal(row.placements[0].artifactHash, sources.acid.sha256);
    assert.equal(row.exportFrames, 192000);
    assert.equal(typeof row.firstExportMs, 'number');
  }));
});
