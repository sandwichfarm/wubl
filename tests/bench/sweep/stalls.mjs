// Intentional page stalls in the packaged app, separate from capacity measurements.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { RINGS } from '../../../packages/engine/src/mix.ts';
import { launchBenchmark, ready } from '../../../apps/desktop/test/session.mjs';
import { artifacts, verifyArtifacts } from './artifacts.mjs';
import { awaitOpenCounters, installClockProof, validClockProof } from './clock-proof.mjs';
import { layoutHash, OUT_DIR } from './lib.mjs';
import { installNativeTiming } from './native-timing.mjs';
import { installProbe } from './probe.mjs';
import { legacyPrototype } from './production-config.mjs';

// Each requested phase gets the same number of 50 and 100 ms interruptions.
// Record the actual clock age too. A timer can cross the next callback.
async function interrupt(trial) {
  const s = window.__wubl, st = s.studio;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const original = st.onAudio, events = [];
  let notify, clock;
  st.onAudio = function(m) {
    if (m.t === 'clock') {
      clock = { at:performance.now(), frame:m.frame, target:m.target };
      notify?.();
      notify = undefined;
    }
    return original.call(this,m);
  };
  const counters = () => {
    const {late,lost,dropped} = st.audio.diagnostics;
    return {xruns:st.xruns,late,nativeLost:lost,dropped,lost:st.lostBlocks};
  };
  async function once(offset, pause) {
    await new Promise((resolve,reject) => {
      const timer = setTimeout(()=>reject(Error('Audio clock stalled before injection')),1000);
      notify = () => { clearTimeout(timer); resolve(); };
    });
    if (offset) await wait(offset);
    const before = counters(), {at,frame,target} = clock;
    const frontier = st.scheduler.frontier, start = performance.now();
    while (performance.now() - start < pause) { /* Controlled main-thread interruption. */ }
    const blocked = performance.now() - start;
    await wait(500);
    const after = counters();
    for (const k of Object.keys(after)) after[k] -= before[k];
    events.push({offset,pause,age:start-at,blocked,frame,target,frontier,...after,
      streaming:s.devices.filter(d=>d.status==='streaming').length});
  }
  window.__clockProof.mark('steady');
  window.__wublNativeTiming.steady();
  try {
    for (let round=0;round<3;round++) {
      for (let i=0;i<4;i++) {
        const offset = (i+round+trial)%4 * 3;
        for (const pause of (round+trial)%2 ? [100,50] : [50,100]) await once(offset,pause);
      }
    }
  } finally { st.onAudio = original; }
  window.__wublProbe.pause();
  window.__clockProof.mark('drain');
  window.__wublNativeTiming.drain();
  await wait(250);
  await window.__wublNativeTiming.waitForDrain();
  const receipts = window.__wublProbe.finish();
  const nativeTiming = window.__wublNativeTiming.finish();
  const clockProof = window.__clockProof.finish();
  return {events,receipts,nativeTiming,clockProof};
}

const env = process.env;
const trial = Number(env.TRIAL ?? 1);
assert.ok(Number.isInteger(trial) && trial>0);
assert.ok(env.DIST && env.ARM && env.WUBL_BENCH_DIR,'Set DIST, ARM and WUBL_BENCH_DIR');
assert.ok(env.WUBL_BENCH_HARDWARE!=='1' && !env.WUBL_BENCH_EXECUTABLE);
assert.ok(!legacyPrototype(env) && env.WUBL_SINK_WORKER!=='1' && env.WUBL_RUNTIME_WORKER!=='1');
const out = resolve(env.OUT ?? OUT_DIR+'/stalls.jsonl'), identity = artifacts(env.DIST);
assert.ok(identity.buildHash && identity.buildHash===identity.nativeBuildHash);
const {page,info,version,errors,close} = await launchBenchmark('desktop',{throttle:1});
try {
  assert.equal(info.driver,'simulated');
  await ready(page,16);
  await awaitOpenCounters(page);
  const song = await layoutHash(page);
  await page.evaluate(installClockProof,40);
  await page.evaluate(installNativeTiming);
  await page.evaluate(()=>{
    const s = window.__wubl;
    window.__clockProof.mark('startup');
    window.__wublNativeTiming.begin();
    s.setMaster(-30);
    s.seek(56*3840);
    s.togglePlay();
  });
  await page.waitForTimeout(2000);
  await page.evaluate(installProbe,RINGS);
  const result = await page.evaluate(interrupt,trial);
  verifyArtifacts(identity,env.DIST);
  const {events,receipts,clockProof}=result;
  assert.equal(events.length,24);
  assert.ok(validClockProof(clockProof,true,40));
  assert.equal(receipts.modulesExpected,16);
  assert.deepEqual(errors,[]);
  mkdirSync(dirname(out),{recursive:true});
  const data = {arm:env.ARM,trial,version,driver:info.driver,layoutHash:song,...identity,...result};
  appendFileSync(out,JSON.stringify(data)+'\n');
  console.log(data.arm,trial,events.length,'interruptions, XRUNs',events.reduce((a,b)=>a+b.xruns,0),'skipped',receipts.skipped);
} finally { await close(); }
