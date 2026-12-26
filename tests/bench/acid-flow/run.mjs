// The operator owns the overall run and log. This process enforces the Acid budget independently.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { arch, cpus, platform, release } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { layoutProof } from '../standalone/chains.mjs';
import { busyPct, machine } from '../standalone/machine.mjs';
import { artifactArm } from '../standalone/plan.mjs';
import { openMeasuredBrowser } from '../standalone/process-run.mjs';
import { artifacts, verifyArtifacts } from '../sweep/artifacts.mjs';
import { freshProfile, withStudio } from './browser.mjs';
import { bassline, config, counts, events, guests, launchOptions, pairs, reference } from './fixture.mjs';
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

async function preflight(session, buildProof, inc, baseline) {
  const lines = Array.from({ length: 32 }, (_, i) => bassline(i));
  const scoreHash = createHash('sha256').update(JSON.stringify({ events, lines })).digest('hex');
  assert.equal(scoreHash, reference.scoreHash, 'Score changed from wubl#177');
  return freshProfile(session, async (page, build) => {
    const sources = await inspect(page, inc);
    const pins = inc ? [null, null] : guests.map(guest => sources[guest.kind].pin);
    const incHash = inc ? sources.acid.sha256 : undefined;
    const clockStepMs = await page.evaluate(timerResolution);
    assert.ok(Number.isFinite(clockStepMs) && clockStepMs > 0, 'Unobservable browser clock');
    const parity = await page.evaluate(workbench, { pins, events, config, compare:true, incHash });
    const host = { os: platform(), release: release(), arch: arch(), cpu: cpus()[0].model, logicalCpus: cpus().length,
      node: process.version, playwright: createRequire(import.meta.url)('playwright/package.json').version,
      chromium: session.browser.version(), launchOptions, sink: 'none', driver: 'AudioWorklet', clockStepMs, baseline };
    return { build, ...buildProof, reference, scoreHash, artifacts: sources, config, counts, pairs, host, parity };
  });
}

async function measure(session, metadata, row) {
  row.version = session.browser.version();
  await freshProfile(session, async (page, build) => {
    assert.equal(build, metadata.build, 'Studio changed mid-run');
    assert.equal(row.version, metadata.host.chromium, 'Chromium changed mid-run');
    const pins = Array(row.count).fill(metadata.artifacts[row.kind].pin);
    const incHash = row.arm === 'A' ? metadata.artifacts.acid.sha256 : undefined;
    row.stage = 'workbench';
    await session.mark('batch-start');
    const timing = await page.evaluate(workbench, { pins, config, events, incHash });
    await session.mark('batch-end');
    Object.assign(row, timings(timing));
    await scene(page, row, layoutProof, session.mark);
  });
  row.stage = 'complete';
}

async function admit({ builds, workDir, signal, baseline }) {
  const metadata = { builds:{} };
  for (const [arm, { dist, revision }] of Object.entries(builds)) {
    const proof = { ...artifacts(dist, null), revision };
    assert(proof.buildHash, 'Studio build missing');
    const info = await withStudio({ dist, workDir, signal }, session =>
      preflight(session, proof, arm === 'A', baseline));
    verifyParity(info.parity);
    metadata.builds[arm] = info;
  }
  const hosts = Object.values(metadata.builds).map(m => m.host.chromium);
  assert.equal(new Set(hosts).size, 1, 'Unequal Chromium builds');
  return metadata;
}

async function benchmark({ builds, workDir, out, deadline }) {
  // Flush an interrupted row and close Chromium before the outer operator signals the process group.
  const signal = AbortSignal.timeout(Math.max(0, deadline - Date.now() - 4000));
  const log = journal(out, 16 * 1024 * 1024);
  const before = machine();
  assert.equal(before.power, 'ac', 'AC power required');
  await delay(2000, undefined, { signal });
  const after = machine();
  const baseline = { before, after, loadAvg: after.load, busyPct: busyPct(before, after) };
  assert.equal(after.power, 'ac', 'AC power required');
  const metadata = await admit({ builds, workDir, signal, baseline });
  log.metadata(metadata);
  async function run(row) {
    const build = artifactArm(row.arm);
    const folder = ['acid', row.count, row.pair, row.arm].join('-');
    const dir = join(workDir, folder);
    row.processPath = folder + '/process.json';
    const launch = options => openMeasuredBrowser({ host:'web', options, dir });
    await withStudio({ dist:builds[build].dist, workDir, signal, launch },
      session => measure(session, metadata.builds[build], row));
  }
  const rows = await collect({ metadata, log, signal, run });
  for (const [id, info] of Object.entries(metadata.builds)) verifyArtifacts(info, builds[id].dist, null);
  signal.throwIfAborted();
  log.summary(summarize(rows, metadata));
}

assert.equal(process.argv.length, 2, 'No benchmark mode overrides');
await benchmark(options(process.env));
