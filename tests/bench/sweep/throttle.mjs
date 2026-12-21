// Check the Studio page and two of its mounted device frames.
// Keep the transport stopped and this probe outside timing runs.
import { requestedScope, throttleTargets } from './throttle-targets.mjs';
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { artifacts, verifyArtifacts } from './artifacts.mjs';
import { launch, ready } from './lib.mjs';
import { launchBenchmark } from '../../../apps/desktop/test/session.mjs';

function work(iterations) {
  let n=1;
  const start=performance.now();
  for(let i=0;i<iterations;i++) n=Math.imul(n^(n>>>16),73244475);
  return {ms:performance.now()-start,n};
}

async function deviceFrame(page,slot) {
  const descriptor=await page.evaluate(slot=>{
    const s=window.__wubl, d=s.devices.find(d=>d.slot===slot && d.status==='streaming');
    if (!d) throw Error('Expected a streaming instrument and insert');
    const element=s.studio.frameOf(d.instanceId);
    if (!element || element.getAttribute('sandbox')!=='allow-scripts') throw Error('Missing isolated frame');
    return {id:d.instanceId,kind:d.kind};
  },slot);
  const el=await page.evaluateHandle(id=>window.__wubl.studio.frameOf(id),descriptor.id);
  const frame=await el.asElement()?.contentFrame();
  await el.dispose();
  assert.ok(frame && frame.url()==='about:srcdoc','Expected a bundled device frame');
  return {frame,kind:descriptor.kind};
}

const {DIST,CHANNEL,TARGET,OUT}=process.env;
const scope=requestedScope(process.env);
const native=TARGET==='desktop', build=artifacts(DIST);
if (native) assert.ok(build.helperHash && build.nativeBuildHash===build.buildHash);
const session=native ? await launchBenchmark('desktop',{throttle:1}) : await launch({dist:DIST,channel:CHANNEL});
try {
  const {page}=session;
  await ready(page,16);
  await page.evaluate(()=>window.__wubl.setMaster(-40));
  await page.waitForTimeout(1500);
  assert.ok(!await page.evaluate(()=>window.__wubl.playing));
  const instrument=await deviceFrame(page,0), insert=await deviceFrame(page,1);
  assert.notEqual(instrument.frame,insert.frame);
  const targets={page,instrument:instrument.frame,insert:insert.frame};
  const devices=[instrument.kind,insert.kind];
  const cdp=await throttleTargets(page, scope==='frames');
  console.log(cdp.detail);
  const channel=native?'electron-native':CHANNEL ?? 'headless-shell';
  const iterations=1<<24;
  const ref=(await page.evaluate(work,iterations)).n;
  for (const {frame} of [instrument,insert]) assert.equal((await frame.evaluate(work,iterations)).n,ref);
  for(const [i,order] of [[1,2,4],[2,4,1],[4,1,2]].entries()) {
    for(const throttle of order) {
      await cdp.apply(throttle);
      await page.waitForTimeout(150);
      const samples={page:[],instrument:[],insert:[]};
      for(let j=0;j<5;j++) {
        for(const [key,frame] of Object.entries(targets)) {
          const result=await frame.evaluate(work,iterations);
          assert.equal(result.n,ref);
          samples[key].push(result.ms);
        }
      }
      assert.ok(cdp.unchanged(),'A renderer frame changed during the exercise');
      const row={...build,targets:cdp.detail,devices,channel,version:session.version,iterations,trial:i+1,throttle,ref,...samples};
      console.log(channel,i+1,throttle,...Object.values(samples).map(values=>values.toSorted((a,b)=>a-b)[2]));
      if (OUT) appendFileSync(OUT,JSON.stringify(row)+'\n');
    }
  }
  assert.deepEqual(session.errors,[]);
  verifyArtifacts(build,DIST);
} finally { await session.close(); }
