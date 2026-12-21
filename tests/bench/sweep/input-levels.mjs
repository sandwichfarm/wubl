// Benchmark the two live input indicators with a reproducible level sequence.
// The transport is stopped and no input or monitor can be opened.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { launch, ready } from './lib.mjs';
import { artifacts, verifyArtifacts } from './artifacts.mjs';

const {DIST,CHANNEL,ARM,TRIAL,OUT}=process.env;
assert.ok(DIST && ARM && OUT, 'Specify DIST, ARM and OUT with a fresh results file');
const build=artifacts(DIST);
const session=await launch({dist:DIST,channel:CHANNEL,query:'?starter'});
const {page}=session;

async function install() {
  const s=window.__wubl, st=s.studio;
  if (s.playing || st.scheduler.playing || st.live!=='off') throw Error('Expected idle input');
  s.armLive=async()=>false;
  st.enableLive=async()=>{ throw Error('Unexpected input request'); };
  s.addDevice('op1-vocoder',4);
  s.track=4; s.deviceSlot=0;
}

async function openIndicators() {
  const s=window.__wubl, st=s.studio;
  if(!s.setSidechain(4,'live')) throw Error('Missing LIVE route');
  s.live=st.live='on';
  st.liveLevel=0;
  Object.defineProperty(st,'performanceReport',{get:()=>window.__inputPressure});
  window.__inputPressure={...s.performance,fps:60};
  s.setLayout(l=>({...l,centre:{view:'record'},right:{open:true,view:'inspect'}}));
}

function rotateIndicators(n) {
  const st=window.__wubl.studio, stats={};
  const watch=(selector,key)=>{
    const meter=document.querySelector(selector);
    if (!meter) throw Error('Missing input bar '+selector);
    stats[key]=0;
    const obs=new MutationObserver(()=>{stats[key]++;});
    obs.observe(meter,{attributes:true,attributeFilter:['style']});
    return obs;
  };
  return new Promise(resolve=>{
    const inspect=watch('.lvl i','inspect'), record=watch('[aria-label="Input level"] i','record');
    let i=0;
    const start=performance.now();
    const update=()=>{
      if(i>=n){
        inspect.disconnect(); record.disconnect();
        resolve({...stats,elapsed:performance.now()-start,frames:i});
        return;
      }
      st.liveLevel=((i++*41)%101)/100;
      requestAnimationFrame(update);
    };
    requestAnimationFrame(update);
  });
}

async function pixels(level) {
  await page.evaluate(value=>{window.__wubl.studio.liveLevel=value;},level);
  await page.waitForTimeout(210);
  const result={};
  for (const [key,selector] of [['record','[aria-label="Input level"]'],['inspect','.lvl']]) {
    const png=await page.locator(selector).screenshot({animations:'disabled',timeout:5000});
    result[key]=await page.evaluate(async data=>{
      const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
      const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
      const c=document.createElement('canvas');
      c.width=bitmap.width; c.height=bitmap.height;
      const ctx=c.getContext('2d');
      ctx.drawImage(bitmap,0,0);
      const samples=ctx.getImageData(0,Math.floor(c.height/2),c.width,1).data;
      return Array.from({length:c.width},(_,i)=>samples[i*4]*65536+samples[i*4+1]*256+samples[i*4+2]);
    },png.toString('base64'));
  }
  return {level,...result};
}

try {
  await ready(page,7);
  await page.evaluate(install);
  await ready(page,8);
  await page.evaluate(openIndicators);
  await page.waitForSelector('.lvl i',{state:'attached',timeout:8000});
  await page.waitForSelector('[aria-label="Input level"] i',{state:'attached',timeout:8000});
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Performance.enable',{timeDomain:'threadTicks'});
  const metrics=()=>cdp.send('Performance.getMetrics').then(({metrics})=>Object.fromEntries(metrics.map(m=>[m.name,m.value])));
  const samples=[];
  for(const fps of [60,15,60]) {
    await page.evaluate(fps=>{window.__inputPressure={...window.__inputPressure,fps};},fps);
    await page.waitForTimeout(450);
    await page.evaluate(rotateIndicators,18);
    const start=await metrics();
    const count=await page.evaluate(rotateIndicators,120);
    const after=await metrics();
    const diff={};
    for (const k of ['ThreadTime','LayoutCount','LayoutDuration','RecalcStyleDuration','ScriptDuration','TaskDuration']) diff[k]=after[k]-start[k];
    assert.ok(count.inspect>=8 && count.record>=8);
    samples.push({fps,...count,...diff});
  }
  const lines=[];
  for (const value of [0,.25,.81,.97,1]) lines.push(await pixels(value));
  assert.deepEqual(session.errors,[]);
  assert.equal(await page.evaluate(()=>!!window.__wubl.studio.liveFifo),false);
  verifyArtifacts(build,DIST);
  const row={...build,arm:ARM,channel:CHANNEL ?? 'headless-shell',version:session.version,trial:Number(TRIAL??1),samples,lines};
  console.log(ARM,CHANNEL,samples.map(({fps,inspect,record,LayoutCount})=>[fps,inspect,record,LayoutCount]));
  appendFileSync(OUT,JSON.stringify(row)+'\n');
} finally { await session.close(); }
