// Observe the advisory estimate immediately before a real edit. These short
// samples exercise the governor. Use the paired sweep for capacity claims.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { artifacts, verifyArtifacts } from './artifacts.mjs';
import { awaitOpenCounters } from './clock-proof.mjs';
import { launch, ready, layoutHash } from './lib.mjs';
import { launchBenchmark } from '../../../apps/desktop/test/session.mjs';

async function measure(page) {
  const N=await page.evaluate(()=>window.__wubl.project.tracks.reduce((sum,t)=>sum+1+t.effects.length,0));
  await ready(page,N);
  await awaitOpenCounters(page);
  const digest=await layoutHash(page);
  const before=await page.evaluate(()=>{
    const s=window.__wubl;
    if (s.playing) throw Error('Expected stopped transport');
    s.seek(56*3840);
    const start=s.studio.xruns;
    s.togglePlay();
    return start;
  });
  await page.waitForTimeout(2000);
  const result=await page.evaluate(async n=>{
    const s=window.__wubl, st=s.studio, samples=[];
    const frame=st.audibleFrame, xruns=st.xruns;
    const tracks=s.project.tracks, track=tracks[0];
    const chain=[track.instrument,...track.effects.filter(e=>!e.bypass)].map(d=>d.kind);
    const peaks=tracks.map(()=>0);
    let last;
    for(let i=0;i<20;i++) {
      await new Promise(resolve=>setTimeout(resolve,250));
      const p=st.performanceReport;
      if (!s.playing || s.devices.length!==n || s.devices.some(d=>d.status!=='streaming')) throw Error('Lost live module');
      if (!p.active || p.calibration!=='ready' || !p.locked || p.horizonMs!==40 || p.adaptiveQuality || p.reduced) throw Error('Changed settings or stale projection');
      for (let t=0;t<tracks.length;t++) peaks[t]=Math.max(peaks[t],st.meters.peaks[t] ?? 0);
      if (p===last) continue;
      last=p;
      const project=kind=>st.projectedLoad(kind);
      const inc=chain.reduce((value,kind)=>value+project(kind)-p.load,0);
      samples.push({load:p.load,headroom:p.headroom,renderer:p.renderer,reply:p.replyP99,margin:p.marginP5,
        fps:p.fps,chainLoad:p.load+inc,chainBasis:chain.map(kind=>st.projectedLoadBasis(kind)),
        effectLoad:project('fx-saturate'),effectBasis:st.projectedLoadBasis('fx-saturate')});
    }
    const audioSec=(st.audibleFrame-frame)/48000;
    const end=st.xruns;
    s.togglePlay();
    return {tracks:tracks.length,effectSlots:track.effects.length,chain,samples,xruns:end-xruns,start:xruns,
      audioSec,peaks};
  },N);
  assert.ok(result.samples.length>=12 && result.audioSec>=4.8 && result.peaks.every(v=>v>0));
  assert.ok(result.samples.every(x=>Number.isFinite(x.load) && x.effectLoad>x.load && x.chainLoad>x.load));
  const {start,...r}=result;
  return {N,layoutHash:digest,startupXruns:start-before,...r};
}

async function observe(session) {
  const {page}=session;
  await ready(page,16);
  await page.evaluate(()=>{
    const s=window.__wubl;
    s.setMaster(-40);
    s.setHorizonLock(40);
  });
  await page.waitForFunction(()=>window.__wubl.studio.performanceReport.calibration==='ready',null,{timeout:15000});
  const reference=await page.evaluate(()=>JSON.parse(localStorage.getItem('wubl:audio-calibration'))?.measurement);
  assert.ok(reference.poly>0 && reference.transport>0);
  const groups=[];
  for(const size of [8,16,32]) {
    await page.evaluate(async size=>{
      const s=window.__wubl;
      while(s.project.tracks.length<size) {
        const at=s.project.tracks.length;
        s.dropTrack(1+at%7,at,true);
        if(s.project.tracks.length!==at+1) throw Error('Could not duplicate track');
        await new Promise(resolve=>setTimeout(resolve,30));
      }
    },size);
    const before=await measure(page);
    await page.evaluate(()=>window.__wubl.addDevice('fx-saturate',0));
    const effect=await measure(page);
    assert.equal(effect.N,before.N+1);
    assert.equal(effect.chain.at(-1),'fx-saturate');
    await page.evaluate(()=>{
      const s=window.__wubl;
      s.dropTrack(0,s.project.tracks.length,true);
    });
    const copy=await measure(page);
    assert.equal(copy.N,effect.N+effect.chain.length);
    groups.push({size,before,effect,copy});
  }
  return {reference,groups};
}

const {DIST,CHANNEL,TARGET,OUT,TRIAL}=process.env;
const native=TARGET==='desktop', build=artifacts(DIST);
if (native) assert.ok(build.helperHash && build.nativeBuildHash===build.buildHash);
const session=native ? await launchBenchmark('desktop',{throttle:1}) : await launch({dist:DIST,channel:CHANNEL});
try {
  const result=await observe(session);
  assert.deepEqual(session.errors,[]);
  verifyArtifacts(build,DIST);
  const row={...build,trial:Number(TRIAL ?? 1),channel:native?'electron-native':CHANNEL ?? 'headless-shell',
    driver:session.info?.driver ?? 'muted-web',version:session.version,...result};
  if (OUT) appendFileSync(OUT,JSON.stringify(row)+'\n');
  console.log(JSON.stringify({channel:row.channel,trial:row.trial,reference:row.reference,
    additions:row.groups.map(g=>[g.before.N,g.effect.N,g.copy.N])}));
} finally { await session.close(); }
