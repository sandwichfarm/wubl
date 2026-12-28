// Test the packaged Studio and Rust mixer without opening an audio device.
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { exerciseHistory, verifyHistory } from '../../../tests/e2e/flow-history.mjs';
import { observeRoute } from './route-playback.mjs';
import { launch, profileDir, ready } from './session.mjs';

async function playback(page) {
  const observation = await page.evaluateHandle(observeRoute);
  try {
    await page.waitForFunction(sample => sample.report.passed, observation);
    const result = await observation.evaluate(sample => {
      sample.unsubscribe();
      window.__wubl.togglePlay();
      return sample.report.passed;
    });
    assert.equal(result.error, '');
    assert.ok(result.frames > 4096 && result.callbacks > 0 && result.master > 0.01);
    assert.equal(result.blocks.length, 3);
    assert.ok(result.blocks.every(n => n > 0));
    return result;
  } finally { await observation.dispose(); }
}

async function load(profile, count, exercise) {
  const session = await launch('desktop', { profile, simulated: true });
  try {
    await ready(session.page, count);
    const report = await exercise(session.page);
    assert.deepEqual(session.errors, []);
    return { version: session.version, ...session.info, report };
  } finally { await session.close(); }
}

const profile = profileDir();
try {
  const first = await load(profile, 16, exerciseHistory);
  const { snapshot, audio } = first.report.reports.at(-1);
  const reopened = await load(profile, 3, async page => {
    const actual = await verifyHistory(page, snapshot);
    assert.deepEqual(actual, audio);
    return { audio: actual, playback: await playback(page) };
  });
  const dir = resolve(process.env.WUBL_EVIDENCE || 'test-results/native', 'desktop');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'flow-history.json'), JSON.stringify({ first, reopened }, null, 2));
} finally {
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
