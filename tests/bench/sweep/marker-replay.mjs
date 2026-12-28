// Untimed lane-identity replay in separately staged applications. Never part
// of the primary scheduler or a substitute for an unmodified capacity run.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { launch, ready } from './lib.mjs';
import { awaitOpenCounters } from './clock-proof.mjs';
import { launchBenchmark } from '../../../apps/desktop/test/session.mjs';
import { layoutProof, prepareChains } from '../standalone/chains.mjs';
import { markLanes, markerProof } from '../standalone/capacity-markers.mjs';
import { abandonedObservation, boundary, endObservation, finishObservation, setupObservation,
  startObservation } from '../standalone/capacity-session.mjs';

const { TARGET, DIST, ARM:arm, TEST_RUN_DIR:dir } = process.env;
const count = Number(process.argv[2] ?? 64);
assert.equal(process.env.FLOW_MATRIX,'1');
assert.ok([16,32,64,96].includes(count));
assert.ok(['desktop','browser'].includes(TARGET));
const app = TARGET === 'desktop' ? await launchBenchmark('desktop',{throttle:1}) :
  await launch({channel:'chromium',dist:DIST});
const {page} = app;
const job = {arm,count,fixture:'chains'};
let layout;
try {
  await ready(page,16);
  await setupObservation(app,{arm,count,fixture:'markers',seconds:4});
  await prepareChains(page,job);
  await ready(page,count);
  await page.evaluate(markLanes);
  await app.mark('admitted');
  layout = await layoutProof(page,job);
  await page.evaluate(() => window.__wubl.setHorizonLock(40));
  await awaitOpenCounters(page);
  await startObservation(app);
  await boundary(app,'play');
  await page.evaluate(() => {
    window.__wubl.seek(56*3840);
    globalThis.__flowGraph.press();
    window.__wubl.togglePlay();
  });
  for (const [phase,blocks] of [['steady-start',100],['steady-end',200],['drain-end',225]]) {
    await page.waitForFunction(n => globalThis.__flowGraph.length >= n,blocks,{timeout:10000});
    await boundary(app,phase);
  }
  await page.evaluate(() => window.__wubl.togglePlay());
  await endObservation(app);
} catch (error) {
  await app.close();
  await abandonedObservation(app,String(error));
  throw error;
}
await app.close();
const observation = await finishObservation(app);
const graph = JSON.parse(await readFile(join(dir,'graph.json'),'utf8'));
const proof = markerProof(graph);
await writeFile(join(dir,'marker.json'), JSON.stringify({arm,count,layout,proof,observation})+'\n',{flag:'wx'});
assert.equal(proof.passed,true,'Missing or misrouted lane marker');
assert.equal(observation.placement.qualified,true);
assert.equal(observation.pcm.matched,true);
assert.equal(observation.cleanFromStart,true,'Failed graph delivery during the lane replay');
