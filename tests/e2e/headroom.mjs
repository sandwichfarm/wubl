// #215. Exercise the same 64-module editing scene in a built browser or packaged desktop.
// TARGET=desktop selects the hidden packaged application with its simulated Rust input.
import assert from 'node:assert/strict';
import { launchBenchmark, starter } from '../../apps/desktop/test/session.mjs';
import { layoutProof } from '../bench/standalone/chains.mjs';
import { awaitOpenCounters } from '../bench/sweep/clock-proof.mjs';
import { launch, ready, layoutHash } from '../bench/sweep/lib.mjs';
import { matchingExports } from '../bench/sweep/workload-checks.mjs';
import {
  installWorkloadInput, setupWorkload, selectWorkloadScene, renderWorkloadScene,
} from '../bench/sweep/workload-scene.mjs';

// The packaged-app check has only the extracted release. Freeze the same ring
// positions as the three reference scenes without loading another engine.
const rings = { RING_TRACKS:64, MASTER_RING:72 };
const target = process.env.TARGET ?? 'browser';
const spec = { arm:'D', fixture:'workload', count:64 };
// The two starter entry points have different live settings. Both render the same scene.
const layouts = {
  browser:'98d89fedeca5ab62c8a5b8ea5e72f36a448dd3bc67eb2043f1d631da043273f8',
  desktop:'88dee27a60ffd324e16327ccf4973206cc486c2b76ce2ae13207bb3877ce2f85',
  scene:'28aecf240c87968068b58b32d01391f9cde94dcff7c9587a655e1acc7a5c6641',
};
// Both frozen pre-FLOW releases produced these exact bytes on both targets.
const wav = '28ed7e53f2d2fca868141aecd75918b2f631671b982942ce5a52920b159e9772';

// Keep actual dispatch and replies untouched. A recovered processor must still fail the test.
function observe({ masterRing, trackVocoder, liveVocoder }) {
  const s = window.__wubl, st = s.studio;
  const { stopDevice, sendRender, onBlock } = st;
  const state = window.__headroom = { stops:[], liveInput:false, trackInput:false, complete:false };
  const expected = new Set(s.devices.map(d => d.instanceId));
  const blocks = new Map();
  function interval(t0) {
    if (!blocks.has(t0)) blocks.set(t0, { ids:new Set(), hot:false, audible:false });
    if (blocks.size > 64) blocks.delete(blocks.keys().next().value);
    return blocks.get(t0);
  }
  function observeInput(track, render) {
    if (render.sidechain?.some(v => Math.abs(v) > 0)) {
      if (track === liveVocoder) state.liveInput = true;
      if (track === trackVocoder) state.trackInput = true;
    }
    if (!state.complete && track === masterRing && render.input.some(v => Number.isFinite(v) && Math.abs(v) > 4)) {
      interval(render.t0).hot = true;
    }
  }
  function observeExport(track, render) {
    const pass = state.export;
    if (track === trackVocoder && render.sidechain?.some(v => Math.abs(v) > 0)) pass.trackInput = true;
    if (track === liveVocoder && render.sidechain) pass.liveInput = true;
    if (track !== masterRing || pass.first) return;
    const input = render.input;
    pass.first = {
      samples:input.length, excursions:input.filter(v => Math.abs(v) > 4).length,
      finite:input.every(Number.isFinite), left:input[44], right:input[657],
    };
  }
  st.stopDevice = function(session, reason) {
    const { kind, track, slot } = session.info;
    state.stops.push({ kind, track, slot, reason });
    return stopDevice.call(this, session, reason);
  };
  st.sendRender = function(session, render) {
    if (st.exporting) observeExport(session.info.track, render);
    else if (render.playing) observeInput(session.info.track, render);
    return sendRender.call(this, session, render);
  };
  st.onBlock = function(session, block) {
    if (!st.exporting && s.playing && !state.complete) {
      const { track, instanceId } = session.info;
      const row = interval(block.t0);
      if (expected.has(instanceId)) row.ids.add(instanceId);
      if (track === masterRing) row.audible = block.pcm.some(v => Number.isFinite(v) && Math.abs(v) > 0);
      state.complete = row.hot && row.audible && row.ids.size === expected.size;
    }
    return onBlock.call(this, session, block);
  };
}

async function assertHealthy(page) {
  const health = await page.evaluate(() => ({
    stops:window.__headroom.stops,
    streaming:window.__wubl.devices.filter(d => d.status === 'streaming').length,
  }));
  assert.deepEqual(health, { stops:[], streaming:spec.count });
}

async function playAndEdit(page, setup) {
  await page.evaluate(observe, setup);
  await awaitOpenCounters(page);
  await page.evaluate(() => window.__wubl.togglePlay());
  await page.waitForFunction(() => {
    const s = window.__wubl, h = window.__headroom;
    if (h.stops.length) throw Error(JSON.stringify(h.stops));
    return s.playing && s.live === 'on' && s.studio.liveStats()?.frames > 0
      && h.liveInput && h.trackInput && h.complete;
  });
  const proof = await layoutProof(page, spec);
  assert.equal(proof.semanticLayoutHash, layouts[target]);
  for (const [mode, view] of [['MIX', 'mix'], ['ARRANGE', 'timeline']]) {
    const edit = await page.evaluate(async mode => {
      const s = window.__wubl;
      s.usePreset(mode);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return { playing:s.playing, view:s.layout.centre.view, track:s.sidechainOf(4)?.kind, live:s.sidechainOf(5)?.kind };
    }, mode);
    assert.deepEqual(edit, { playing:true, view, track:'track', live:'live' });
    await assertHealthy(page);
  }
}

async function checkExports(page) {
  await page.evaluate(selectWorkloadScene);
  const proof = await layoutProof(page, spec);
  assert.equal(proof.semanticLayoutHash, layouts.scene);
  const hashes = [proof.layoutHash], renders = [];
  for (let pass = 0; pass < 2; pass++) {
    await page.evaluate(() => { window.__headroom.export = { trackInput:false, liveInput:false }; });
    const result = await page.evaluate(renderWorkloadScene, false);
    renders.push(result);
    hashes.push(await layoutHash(page));
    const capture = await page.evaluate(() => window.__headroom.export);
    assert.deepEqual(capture, {
      trackInput:true, liveInput:false,
      first:{ samples:1024, excursions:431, finite:true, left:4.227916240692139, right:4.756643772125244 },
    });
    assert.equal(result.sha, wav);
    assert.equal(result.bytes, 3356944);
    assert.equal(result.rate, 48000);
    assert.equal(result.channels, 2);
    assert.equal(result.bits, 16);
    assert.equal(result.peak, 4126);
    assert.equal(result.clipped, 0);
    await assertHealthy(page);
  }
  assert.ok(matchingExports(renders[0], renders[1], hashes));
}

assert.ok(['browser','desktop'].includes(target), 'TARGET must be browser or desktop');
const session = target === 'desktop'
  ? await launchBenchmark('desktop', { throttle:1 })
  : await launch({ dist:process.env.DIST, channel:process.env.CHANNEL, query:'?starter' });
try {
  const { page } = session;
  if (target === 'desktop') {
    assert.equal(await session.app.evaluate(({ app }) => app.isPackaged), true);
    await starter(page);
  } else await ready(page, 7);
  await page.evaluate(() => {
    const s = window.__wubl;
    s.setHorizonLock(null);
    if (!s.studio.audio.native) s.studio.horizonMs = 40;
  });
  await installWorkloadInput(session, target);
  const setup = await page.evaluate(setupWorkload, { ...rings, modules:spec.count, startMode:'manual' });
  assert.equal(setup.loaded.length, spec.count);
  assert.ok(setup.loaded.every(d => d.status === 'streaming'));
  await playAndEdit(page, setup);
  await checkExports(page);
  assert.deepEqual(session.errors, []);
} finally {
  await session.close();
}
