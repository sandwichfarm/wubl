import assert from 'node:assert/strict';
import { join } from 'node:path';
import { build } from 'esbuild';
import { layoutProof, prepareChains } from '../standalone/chains.mjs';
import { launch, ready } from '../sweep/lib.mjs';
import { sha } from '../standalone/manifest.mjs';
import { readProcess } from '../standalone/process-report.mjs';
import { workerMode } from '../standalone/plan.mjs';
import { asset, sampleFiles, sdkFixture } from './inventory.mjs';
import { distribution, profiling, unmodified } from './plan.mjs';
import { fixturePolicy, isolatedHost, probePage } from './isolated-host.mjs';
import { profile } from './profile.mjs';

const starterCount = 16;

// Independent little-endian f32 references. For integer input u the expected
// samples are u/1024, u/(512+abs(u)), and u/2048 over all post-warmup blocks.
export const probePcm = Object.freeze({
  transport:'f129f0ac7921c1f18d0790c238033e49af67c9c3ab4abb6ac07d52c9a1130b34',
  dsp:'6f878de597ecfa81b72a728de2f2148e9df5311b3a2369e721c4f448e36720ec',
  restricted:'0d84627be78fd9f212a5b9eb1b7d6057a8063a78695ff63690ad82e0d18f6187',
});

export async function fixture(spec, root) {
  const { series, arm } = spec;
  const options = { title:'Probe' };
  if (series === 'restricted' || series === 'pinned') {
    const { html, wasm } = sampleFiles('gain');
    const binary = arm === 'E' || arm === 'W';
    const source = binary ? wasm : html;
    const hash = sha(source);
    if (series === 'pinned') {
      assert.ok(binary, 'Only the reviewed binary is a matched pin control');
      options.applicationPin = hash;
    }
    return {
      projection:binary ? 'wasm' : 'iframe', source:binary ? wasm.toString('base64') : source,
      options:{ ...options, protocol:'flow', hash }, artifact:asset(source),
    };
  }
  const guest = await sdkFixture(root, arm, series);
  options.hash = guest.artifact.sha256;
  if (arm !== 'D' && arm !== 'I') return { ...guest, options };
  return {
    ...guest, projection:'iframe',
    options:{ ...options, protocol:'flow', applicationPin:options.hash },
  };
}

export async function browserCode() {
  const { outputFiles } = await build({
    entryPoints:[join(import.meta.dirname,'probe.mjs')], write:false, bundle:true,
    platform:'browser', format:'iife', globalName:'Probe', legalComments:'none', logLevel:'silent',
  });
  return outputFiles[0].text;
}

function probeParams(row) {
  const limited = row.series === 'restricted' || row.series === 'pinned';
  return {
    task:limited ? 'restricted' : row.series === 'packed' ? 'transport' : row.series, count:row.count, blocks:limited ? 32 : 375,
    warm:limited ? 4 : 32, directFirst:row.round % 2 !== 0,
  };
}

function checkOwnership(obs,row) {
  assert.equal(obs.detached.length,row.count);
  assert.ok(obs.detached.every(n => Number.isInteger(n) && n >= 0 && n <= row.blocks));
  const expectedMove = !obs.direct && 'IW'.includes(row.arm) && row.series !== 'packed';
  if (expectedMove || obs.direct || row.series === 'packed') {
    assert.ok(obs.detached.every(n => n === (expectedMove ? row.blocks : 0)), 'Ownership mismatch');
  }
}

function checkWorkload(row) {
  const planned = probeParams(row);
  for (const [field, value] of Object.entries(planned)) assert.equal(row[field], value, 'Wrong workload');
  assert.ok(planned.task === 'restricted' ? [16,64].includes(row.count) : row.count === 1, 'Wrong guest count');
  const expected = 'AB'.includes(row.arm) ? 'inc' : 'flow';
  assert.ok(row.mounts.length === row.count && row.mounts.every(m =>
    m.transport === expected && m.hash === row.artifact.sha256), 'Wrong binding');
  assert.ok(row.mounts.every(m => m.mountedMs >= 0 && m.helloMs >= m.mountedMs &&
    m.initMs >= m.helloMs && m.initMs <= row.allReadyMs) &&
    row.allReadyMs >= 0 && row.allReadyMs <= 8000, 'Introduction limit');
}

export function checkProbe(row) {
  checkWorkload(row);
  assert.equal(row.observations.length, row.task === 'dsp' ? 2 : 1);
  for (const [i,obs] of row.observations.entries()) {
    assert.equal(obs.direct, row.task === 'dsp' && (i === 0 ? row.directFirst : !row.directFirst));
    assert.equal(obs.pcm, probePcm[row.task], 'PCM differs');
    assert.equal(obs.frames, row.count * row.blocks * 512);
    assert.equal(obs.batchMs.length, row.blocks);
    assert.equal(obs.receiptMs.length, row.blocks);
    assert.ok(obs.batchMs.every((t,k) => t >= obs.receiptMs[k] && t <= 1500), 'Response limit');
    assert.ok(Number.isFinite(obs.elapsedMs) && obs.elapsedMs > 0);
    assert.ok(obs.elapsedMs + 1e-6 >= obs.batchMs.reduce((sum,t) => sum+t,0), 'Missing batch time');
    checkOwnership(obs,row);
    obs.latencyMs = distribution(obs.batchMs);
    obs.receiptLatencyMs = distribution(obs.receiptMs);
    obs.zeroTicks = obs.batchMs.filter(n => n === 0).length;
    obs.framesPerSecond = obs.frames * 1000 / obs.elapsedMs;
  }
}

async function runProbe(page, ctx, bundle) {
  const { row, code } = ctx, { guest, host } = bundle;
  row.stage = 'isolate';
  await probePage(page, new URL('/probe.html', page.url()).href);
  const params = probeParams(row);
  Object.assign(row, params, {
    applicationPinned:!!guest.options.applicationPin, projection:guest.projection ?? 'iframe',
    artifact:guest.artifact, kernel:guest.kernel, driverHash:sha(code),
  });
  // Only release SDK bundles and these two checked-in authored examples enter this expression.
  row.stage = 'guest-probe';
  const input = JSON.stringify({ ...params, fixture:guest });
  const source = [
    '(async () => {', host, code, 'const host = new TestHost.DeviceHost(document.body);',
    'try { return await Probe.run(' + input + ', host); } finally { host.dispose?.(); }', '})()',
  ].join('\n');
  Object.assign(row, await page.evaluate(source));
  checkProbe(row);
}

async function landing(page, services) {
  await services.ready(page, starterCount);
  const info = await page.evaluate(() => {
    const st = window.__wubl.studio, nav = performance.getEntriesByType('navigation')[0];
    const resources = performance.getEntriesByType('resource').filter(r => r.name.startsWith(location.origin + '/'));
    return {
      readyFromNavigationMs:performance.now(), loadMs:nav.duration, audioDriver:st.audio.driver,
      rate:st.ctx.sampleRate, state:st.ctx.state, resources:resources.length,
      transferBytes:[nav,...resources].reduce((n,r) => n+r.transferSize,0),
      encodedBytes:[nav,...resources].reduce((n,r) => n+r.encodedBodySize,0),
    };
  });
  assert.equal(info.rate, 48000);
  assert.equal(info.state, 'running');
  return info;
}

async function chains(session, ctx, start, phase) {
  const { row, services } = ctx, { page } = session;
  const { arm, count } = row;
  row.stage = phase + '-landing';
  const initial = await landing(page, services);
  const landingMs = performance.now()-start;
  await page.evaluate(() => window.__wubl.setMaster(-40));
  row.stage = phase + '-mount';
  const before = performance.now();
  await services.prepareChains(page, { arm, count });
  const synchronizedMs = performance.now()-before;
  row.stage = phase + '-ready';
  await services.ready(page, count);
  const mountMs = performance.now()-before;
  await Promise.all([page.waitForTimeout(600), phase !== 'warm' && session.mark('admitted')]);
  const settledMountMs = performance.now()-before;
  await page.evaluate(() => window.__wubl.setHorizonLock(40));
  const proof = await services.layoutProof(page, { arm, fixture:'chains', count });
  const workers = await page.evaluate(() => [...window.__wubl.studio.devices].flatMap(([id,d]) => {
    const hash = d.handle?.processingWorkerHash;
    return hash ? [{ id, hash }] : [];
  }));
  for (const { id, hash } of workers) {
    assert.ok(proof.placements.some(p => p.id === id && p.kind === 'fx-saturate'));
    assert.ok(ctx.policy.pins.includes(hash), 'Wrong processor digest');
  }
  workers.sort((a,b) => a.id.localeCompare(b.id));
  return { ...initial, ...proof, workers, count, landingMs, synchronizedMs, mountMs, settledMountMs };
}

async function launchPair(session, ctx, start) {
  const { page } = session, { row } = ctx;
  row.cold = await chains(session, ctx, start, 'cold');
  // Reuse Chromium, clear this throwaway origin's project data, preserve no-store HTTP.
  row.stage = 'reset-origin';
  const url = page.url(), origin = new URL(url).origin;
  await page.goto('about:blank');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes:'local_storage,indexeddb,cache_storage' });
  await cdp.detach();
  const warm = performance.now();
  await page.goto(url);
  row.warm = await chains(session, ctx, warm, 'warm');
  assert.equal(row.cold.semanticLayoutHash, row.warm.semanticLayoutHash, 'Warm score mismatch');
  assert.deepEqual(row.cold.placements, row.warm.placements, 'Warm placements changed');
  assert.deepEqual(row.cold.workers, row.warm.workers, 'Warm workers changed');
}

async function inStudio(session, ctx, start, guest) {
  const { row, services, dir } = ctx;
  if (guest) {
    row.stage = 'starter-ready';
    row.landing = await landing(session.page, services);
    return runProbe(session.page, ctx, guest);
  }
  if (row.series === 'launch') return launchPair(session, ctx, start);
  row.workerMode = workerMode(row,ctx.policy);
  if (!unmodified(row)) {
    await services.setupObservation(session, {
      arm:row.arm, count:row.count, seconds:34, fixture:'chains', dir, workerMode:row.workerMode,
    });
  }
  row.graph = await chains(session, ctx, start, 'profile');
  await profile(session, ctx);
}

async function probeBundle(row, root, inventory) {
  if (row.series === 'launch' || profiling(row)) return null;
  const guest = await fixture(row, root);
  if (row.series === 'restricted' || row.series === 'pinned') {
    const source = inventory?.tasks?.find(t => t.name === 'gain');
    if (source) assert.equal(guest.artifact.sha256,source[guest.projection].artifact.sha256,'Wrong guest digest');
    row.sharedGain = { producer:'I', authorization:row.series, projection:guest.projection };
  }
  const policy = await fixturePolicy(root, row, guest.artifact.sha256);
  const host = await isolatedHost(root, policy);
  row.probeHost = { sha256:sha(host), policy:policy ? sha(policy) : null };
  return { guest, host };
}

export async function browserServices() {
  const observation = await import('../standalone/capacity-session.mjs');
  return { ...observation, launch, ready, prepareChains, layoutProof, readProcess };
}

export async function trial(build, ctx) {
  const { row, services, dir, signal } = ctx;
  row.stage = 'fixture';
  const guest = await probeBundle(row, build.root, ctx.summary?.authoring);
  signal.throwIfAborted();
  row.stage = 'launch';
  row.resourceMode = row.series === 'boundary' ? 'boundary' : 'full';
  const start = performance.now();
  const session = await services.launch({
    dist:build.dist, channel:'chromium', dir, resourceMode:row.resourceMode, steadyMs:34000,
  });
  let closing;
  const close = () => closing ??= session.close();
  const abort = () => { void close().catch(() => { /* Awaited again below to record shutdown failure. */ }); };
  signal.addEventListener('abort', abort, { once:true });
  try {
    row.version = session.version;
    signal.throwIfAborted();
    await inStudio(session, ctx, start, guest);
    row.stage = 'close';
  } finally {
    signal.removeEventListener('abort', abort);
    row.pageErrors = session.errors.length;
    await close();
    if (profiling(row) && !unmodified(row) && row.stage !== 'close') {
      await services.abandonedObservation(session,'diagnostic-failure');
    }
  }
  row.stage = 'accounting';
  const process = services.readProcess(dir);
  assert.equal(process.runtime, row.version, 'Wrong runtime');
  const window = process.windows?.profile;
  row.accounting = { terminal:process.terminal?.ok ?? null, window };
  if (profiling(row) && !unmodified(row)) row.observation = await services.finishObservation(session);
  row.stage = 'complete';
}
