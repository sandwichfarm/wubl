import assert from 'node:assert/strict';
import { join } from 'node:path';
import { build } from 'esbuild';
import { layoutProof, prepareChains } from '../standalone/chains.mjs';
import { launch, ready } from '../sweep/lib.mjs';
import { sha } from '../standalone/manifest.mjs';
import { asset, sampleFiles, sdkFixture } from './inventory.mjs';
import { distribution } from './plan.mjs';
import { profile } from './profile.mjs';

const starterCount = 16;

export async function fixture(spec, root) {
  const { series, arm } = spec;
  const options = { title:'Probe' };
  if (series === 'restricted') {
    const { html, wasm } = sampleFiles('gain');
    const source = arm === 'E' ? wasm : html;
    return {
      projection:arm === 'E' ? 'wasm' : 'iframe', source:arm === 'E' ? wasm.toString('base64') : source,
      options:{ ...options, protocol:'flow', hash:sha(source) }, artifact:asset(source),
    };
  }
  const guest = await sdkFixture(root, arm, series);
  options.hash = guest.artifact.sha256;
  if (arm !== 'D') return { ...guest, options };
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

async function isolate(page) {
  await page.evaluate(async () => {
    const s = window.__wubl, p = s.project;
    await s.projectReady;
    const empty = { ...p.tracks[0], instrument:null, effects:[], sends:[], slots:p.tracks[0].slots.map(() => null) };
    s.replaceProject({ ...p, bpm:120, masterEffects:[], returns:[], arrangement:undefined, tracks:[empty] });
    await s.studio.syncDevices();
  });
  await page.waitForFunction(() => window.__wubl.devices.length === 0, null, { timeout:15_000 });
}

async function runProbe(page, spec, guest, code) {
  await isolate(page);
  const limited = spec.series === 'restricted';
  const params = {
    task:spec.series, count:limited ? 16 : 1, blocks:limited ? 32 : 375,
    warm:limited ? 4 : 32, directFirst:spec.round % 2 !== 0,
  };
  // Only release SDK bundles and these two checked-in authored examples enter this expression.
  const source = '(() => {\n' + code + '\nreturn Probe.run(' + JSON.stringify({ ...params, fixture:guest }) + ')})()';
  const result = await page.evaluate(source);
  const expected = ({ A:'inc', C:'flow', D:'flow', E:'flow' })[spec.arm];
  assert.ok(result.mounts.length === params.count && result.mounts.every(m => m.transport === expected));
  for (const row of result.observations) {
    row.latencyMs = distribution(row.batchMs);
    row.framesPerSecond = row.frames * 1000 / row.elapsedMs;
    assert.ok(Number.isFinite(row.framesPerSecond));
  }
  return {
    ...result, ...params, applicationPinned:!!guest.options.applicationPin,
    artifact:guest.artifact, kernel:guest.kernel, driverHash:sha(code),
  };
}

async function landing(page) {
  await ready(page, starterCount);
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

async function chains(page, arm, start, count) {
  const initial = await landing(page);
  const landingMs = performance.now()-start;
  await page.evaluate(() => window.__wubl.setMaster(-40));
  const before = performance.now();
  await prepareChains(page, { arm, count });
  await ready(page, count);
  const mountMs = performance.now()-before;
  await page.evaluate(() => window.__wubl.setHorizonLock(40));
  const proof = await layoutProof(page, { arm, fixture:'chains', count });
  return { ...initial, ...proof, count, landingMs, mountMs };
}

async function launchPair(page, arm, cold) {
  // Keep the process warm, reset the throwaway origin's project state. The local server sends no-store.
  const url = page.url(), origin = new URL(url).origin;
  await page.goto('about:blank');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes:'local_storage,indexeddb,cache_storage' });
  await cdp.detach();
  const start = performance.now();
  await page.goto(url);
  const warm = await chains(page, arm, start, starterCount);
  assert.equal(cold.semanticLayoutHash, warm.semanticLayoutHash, 'Warm score mismatch');
  return { cold, warm };
}

async function inStudio(session, task) {
  const { page } = session;
  const { spec, start, signal, guest, code } = task;
  if (guest) return { landing:await landing(page), ...await runProbe(page, spec, guest, code) };
  const graph = await chains(page, spec.arm, start, spec.series === 'memory' ? 64 : starterCount);
  if (spec.series === 'launch') return launchPair(page, spec.arm, graph);
  return { graph, ...await profile(session, signal, graph.count) };
}

export async function trial(spec, build, signal, code) {
  const guest = ['transport','dsp','restricted'].includes(spec.series) ? await fixture(spec, build.root) : null;
  signal.throwIfAborted();
  const start = performance.now();
  const session = await launch({ dist:build.dist, channel:'chromium' });
  const close = () => { void session.browser.close().catch(() => null); };
  signal.addEventListener('abort', close, { once:true });
  try {
    signal.throwIfAborted();
    const data = await inStudio(session, { spec, start, signal, guest, code });
    return { ...data, driver:'muted-web', version:session.version, pageErrors:session.errors.length };
  } finally {
    signal.removeEventListener('abort', close);
    await session.close();
  }
}
