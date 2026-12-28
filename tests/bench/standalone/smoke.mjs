// Correctness only. No playback, timing collection or benchmark records.
// Without an operator manifest this checks just the three new placements.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { launch, ready } from '../sweep/lib.mjs';
import { layoutProof, prepareChains } from './chains.mjs';
import { artifactArm } from './plan.mjs';
import { readJson } from './manifest.mjs';
import { RING_TRACKS, MASTER_RING } from '../../../packages/engine/src/mix.ts';
import { launchBenchmark, starter } from '../../../apps/desktop/test/session.mjs';

const native = process.argv[3] === '--desktop';
const builds = process.argv[2] ? readJson(process.argv[2]).builds : {
  I: { dist:resolve(process.env.DIST ?? 'apps/studio/dist') },
};

function desktop(build) {
  assert.ok(build.desktop && !process.env.WUBL_BENCH_EXECUTABLE);
  assert.equal(process.env.WUBL_TEST_CLOCK,'1');
  assert.equal(process.env.WUBL_TEST_HIDDEN,'1');
  assert.equal(process.env.WUBL_BENCH_HARDWARE,'0');
  process.env.WUBL_BENCH_DIR = build.desktop;
  return launchBenchmark('desktop');
}

async function inspect(arm, query, run) {
  const build = builds[artifactArm(arm)];
  const session = await (native ? desktop(build) : launch({ dist:build.dist, channel:'chromium', query }));
  try {
    if (native) assert.equal(session.info.driver, 'simulated');
    if (native && query === '?starter') await starter(session.page);
    const result = await run(session.page);
    assert.deepEqual(session.errors, []);
    return result;
  } finally { await session.close(); }
}

async function paired(page, arm) {
  await ready(page, 16);
  const control = await prepareChains(page, { arm, count:16 });
  await ready(page, 16);
  const actual = await layoutProof(page, { arm, fixture:'chains', count:16 });
  if (!native || actual.outputRate !== null) assert.equal(actual.outputRate, 48000);
  assert.deepEqual(actual.placements.map(({id,kind,pin}) => ({id,kind,pin})), control.placements);
  return actual.semanticLayoutHash;
}

const layouts = new Set();
for (const arm of builds.A ? 'ABCDEFIWM' : 'IWM') {
  layouts.add(await inspect(arm, '', page => paired(page, arm)));
}
assert.equal(layouts.size, 1, 'Acid chains differ beyond the expected pins');

for (const arm of builds.A ? 'ACDI' : 'I') {
  await inspect(arm, '?starter', async page => {
    await ready(page, 7);
    await layoutProof(page, { arm, fixture:'workload', count:7 });
    const count = await page.evaluate(async ({ first, master }) => {
      const s = window.__wubl;
      s.addDevice('op1-vocoder', 4);
      s.setSidechain(4, 0);
      s.addDevice('fx-saturate', 0);
      s.dropTrack(0, s.project.tracks.length, true);
      s.addModuleAt('fx-reverb', { track:first+s.addReturn(), slot:0 });
      s.addModuleAt('fx-squash', { track:master, slot:0 });
      await s.studio.syncDevices();
      return s.devices.length;
    }, { first:RING_TRACKS, master:MASTER_RING });
    await ready(page, count);
    const { placements } = await layoutProof(page, { arm, fixture:'workload', count });
    for (const kind of ['op1-vocoder','fx-saturate','fx-reverb','fx-squash']) {
      assert.ok(placements.some(p => p.kind === kind));
    }
  });
}
