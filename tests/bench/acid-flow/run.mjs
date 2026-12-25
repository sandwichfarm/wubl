// The operator owns the overall run and log. This process enforces the Acid budget independently.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { arch, cpus, platform, release } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { layoutProof } from '../standalone/chains.mjs';
import { busyPct, machine } from '../standalone/machine.mjs';
import { artifacts, verifyArtifacts } from '../sweep/artifacts.mjs';
import { freshProfile, launchOptions, withStudio } from './browser.mjs';
import { bassline, config, counts, events, guests, pairs } from './fixture.mjs';
import { collect, journal, options } from './journal.mjs';
import { summarize } from './report.mjs';
import { scene } from './scene.mjs';
import { inspect, timings, verifyParity, workbench } from './workbench.mjs';

function timerResolution() {
  let before = performance.now(), step = Infinity;
  for (let i = 0; i < 100000; i++) {
    const now = performance.now();
    if (now > before) step = Math.min(step, now - before);
    before = now;
  }
  return step;
}

const reference = {
  source: 'b77c1c45f827f990c494a2d0ea09f4d902c6d54f',
  guestHashes: {
    acid: 'eefa1640e6fceb84814c6dd7f35ce661c5cb4f8b34f8433ebf17f74411f74ecf',
    'acid-wasm': '33dab57494fc60bb748a27154159145cf1e43afba36f78e8678e72ae1a84bf45',
  },
  scoreHash: '4480cc8f5d3905b4aedebe6375061a6f9a311bf7d11e19dea5bb21c04a6997fa',
};

async function preflight(session, buildProof, baseline) {
  const lines = Array.from({ length: 32 }, (_, i) => bassline(i));
  const scoreHash = createHash('sha256').update(JSON.stringify({ events, lines })).digest('hex');
  assert.equal(scoreHash, reference.scoreHash, 'Score changed from wubl#177');
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  return freshProfile(session, async (page, build) => {
    const sources = await inspect(page);
    const pins = guests.map(guest => sources[guest.kind].pin);
    const clockStepMs = await page.evaluate(timerResolution);
    const parity = await page.evaluate(workbench, { pins, events, config, compare: true });
    const host = { os: platform(), release: release(), arch: arch(), cpu: cpus()[0].model, logicalCpus: cpus().length,
      node: process.version, playwright: createRequire(import.meta.url)('playwright/package.json').version,
      chromium: session.browser.version(), launchOptions, sink: 'none', driver: 'AudioWorklet', clockStepMs, baseline };
    return { build, ...buildProof, revision, reference, scoreHash, artifacts: sources, config, counts, pairs, host, parity };
  });
}

async function measure(session, metadata, row) {
  await freshProfile(session, async (page, build) => {
    assert.equal(build, metadata.build, 'Studio changed mid-run');
    const pins = Array(row.count).fill(metadata.artifacts[row.kind].pin);
    row.stage = 'workbench';
    const timing = await page.evaluate(workbench, { pins, config, events });
    Object.assign(row, timings(timing));
    await scene(page, row, layoutProof);
  });
  row.stage = 'complete';
}

async function benchmark({ dist, workDir, out, deadline }) {
  // Flush an interrupted row and close Chromium before the outer operator signals the process group.
  const signal = AbortSignal.timeout(Math.max(0, deadline - Date.now() - 4000));
  const log = journal(out);
  const proof = artifacts(dist, null);
  assert(proof.buildHash, 'Studio build missing');
  const before = machine();
  assert.equal(before.power, 'ac', 'AC power required');
  await delay(2000, undefined, { signal });
  const after = machine();
  const baseline = { before, after, loadAvg: after.load, busyPct: busyPct(before, after) };
  assert.equal(after.power, 'ac', 'AC power required');
  const result = await withStudio({ dist, workDir, signal }, async session => {
    const metadata = await preflight(session, proof, baseline);
    log.metadata(metadata);
    verifyParity(metadata.parity);
    const rows = await collect({ metadata, log, signal, run: row => measure(session, metadata, row) });
    return summarize(rows, metadata);
  });
  verifyArtifacts(proof, dist, null);
  signal.throwIfAborted();
  log.summary(result);
}

assert.equal(process.argv.length, 2, 'No benchmark mode overrides');
await benchmark(options(process.env));
