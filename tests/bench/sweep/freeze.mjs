// Time an explicit freeze separately from the module-count sweep. The musician
// requested fewer live processors here. No frozen song qualifies a capacity point.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { artifacts, verifyArtifacts } from './artifacts.mjs';
import { awaitOpenCounters } from './clock-proof.mjs';
import { launch, ready, sample, cpuDelta, layoutHash } from './lib.mjs';
import { launchBenchmark, starter } from '../../../apps/desktop/test/session.mjs';

async function observe({page,pid},modules) {
  await ready(page,modules,15000);
  await awaitOpenCounters(page);
  const setup=await page.evaluate(()=>{
    const s=window.__wubl;
    if(s.playing || s.studio.scheduler.playing) throw Error('Expected stopped transport');
    s.seek(0);
    const start=s.studio.xruns;
    s.togglePlay();
    return {start,frozen:!!s.project.tracks[3].frozen};
  });
  await page.waitForTimeout(1500);
  const begin=sample(pid);
  const result=await page.evaluate(async modules=>{
    const s=window.__wubl, st=s.studio, samples=[], peaks=[0,0,0,0];
    const frame=st.audibleFrame, start=st.xruns;
    let last;
    for(let i=0;i<24;i++) {
      await new Promise(resolve=>setTimeout(resolve,250));
      const p=st.performanceReport;
      if (!s.playing || s.devices.length!==modules || s.devices.some(d=>d.status!=='streaming')) throw Error('Lost live module');
      if (!p.active || !p.locked || p.horizonMs!==40 || p.adaptiveQuality || p.reduced) throw Error('Changed settings');
      for (let t=0;t<4;t++) peaks[t]=Math.max(peaks[t],st.meters.peaks[t] ?? 0);
      if (p===last) continue;
      last=p;
      const order=p.tracks.filter(t=>s.freezeBlocker(t.track)===null);
      samples.push({load:p.load,headroom:p.headroom,replyP99:p.replyP99,marginP5:p.marginP5,
        first:order[0]?.track,pad:order.find(t=>t.track===3)?.ms ?? null});
    }
    return {samples,peaks,start,xruns:st.xruns-start,audioSec:(st.audibleFrame-frame)/48000};
  },modules);
  const cpu=cpuDelta(begin,sample(pid));
  assert.ok(result.samples.length>=16 && result.audioSec>=5.8 && result.peaks.every(v=>v>0));
  const {start,...r}=result;
  return {modules,frozen:setup.frozen,startupXruns:start-setup.start,...r,cpu};
}

async function exercise(session) {
  const {page}=session;
  await page.evaluate(()=>{
    const s=window.__wubl;
    s.setMaster(-40);
    s.setHorizonLock(40);
    for(let i=0;i<3;i++) s.addDevice('fx-saturate',3);
    if(!s.placeScene(1,0,8)) throw Error('Cannot place GROOVE');
  });
  await ready(page,10);
  const digest=await layoutHash(page);
  const live=await observe(session,10);
  const frozen=await page.evaluate(async()=>{
    const s=window.__wubl, p=s.studio.performanceReport;
    const recommendation=p.tracks.find(({track})=>s.freezeBlocker(track)===null);
    if(recommendation?.track!==3) throw Error('Expected PAD, got '+JSON.stringify(recommendation));
    return {track:recommendation.track+1,...await s.freeze(recommendation.track)};
  });
  assert.equal(frozen.ok,true,JSON.stringify(frozen));
  assert.equal(frozen.track,4);
  assert.deepEqual(frozen.rendered_tracks,[4]);
  const cached=await observe(session,5);
  await page.evaluate(()=>{
    const s=window.__wubl;
    s.togglePlay();
    const id=s.project.tracks[3].frozen.sample;
    window.__padPcm=s.studio.frozenPcm.get(id);
    s.unfreeze(3);
  });
  const restored=await observe(session,10);
  await page.evaluate(()=>window.__wubl.togglePlay());
  assert.equal(await layoutHash(page),digest);
  const check=await page.evaluate(async()=>{
    const st=window.__wubl.studio;
    // Freeze removes exactly the insert chain's declared latency and trims
    // sub-threshold release tails. Compare against a whole-song post-FX tap.
    const latency=st.chainLatency(3);
    const data=await st.renderBuffers({startTick:0,endTick:3840*8},10,[{only:new Set([3]),tap:'post-fx'}]);
    const raw=data.pcm[0], saved=window.__padPcm;
    if(data.skipped.length || !saved || !latency || saved.length<2*(data.bodyFrames-latency) ||
      saved.length>raw.length-2*latency) throw Error('Incomplete freeze reference');
    let peak=0,maxError=0,tail=0,unaligned=0;
    for (let i=0;i<saved.length;i++) {
      const expected=raw[i+2*latency];
      peak=Math.max(peak,Math.abs(expected));
      maxError=Math.max(maxError,Math.abs(expected-saved[i]));
      unaligned=Math.max(unaligned,Math.abs(raw[i]-saved[i]));
    }
    for (let i=saved.length+2*latency;i<raw.length;i++) tail=Math.max(tail,Math.abs(raw[i]));
    return {samples:saved.length,latency,peak,maxError,unaligned,tail};
  });
  assert.ok(check.peak>.001 && check.maxError<1e-4 && check.unaligned>.001 && check.tail<=1e-6,JSON.stringify(check));
  assert.ok(!live.frozen && cached.frozen && !restored.frozen);
  return {layoutHash:digest,frozenFrames:frozen.frames,live,cached,restored,check};
}

const {DIST,CHANNEL,TARGET,OUT,TRIAL}=process.env;
const native=TARGET==='desktop', build=artifacts(DIST);
if (native) assert.ok(build.helperHash && build.nativeBuildHash===build.buildHash);
const session=native ? await launchBenchmark('desktop',{throttle:1}) : await launch({dist:DIST,channel:CHANNEL,query:'?starter'});
try {
  if(native) await starter(session.page);
  else await ready(session.page,7);
  const result=await exercise(session);
  assert.deepEqual(session.errors,[]);
  verifyArtifacts(build,DIST);
  const row={...build,trial:Number(TRIAL ?? 1),channel:native?'electron-native':CHANNEL ?? 'headless-shell',
    driver:session.info?.driver ?? 'muted-web',version:session.version,...result};
  if (OUT) appendFileSync(OUT,JSON.stringify(row)+'\n');
  console.log(JSON.stringify({channel:row.channel,trial:row.trial,check:row.check,
    cpu:[row.live,row.cached,row.restored].map(s=>s.cpu.complete?s.cpu.pct:null)}));
} finally { await session.close(); }
