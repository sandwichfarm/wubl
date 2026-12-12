import { launch, ready, starter, exportScene } from './session.mjs';
import { cpus,release } from 'node:os';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeFileSync,readFileSync,existsSync,mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { executable,root,resources } from '../paths.mjs';

const base=resolve(process.argv[2] || 'test-results/base-53b4120/apps/studio/dist');
const dir=resolve(process.argv[3] || 'test-results/comparison');
const repetitions=Number(process.env.TRIALS || 5);
mkdirSync(dir,{recursive:true});
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const build={
  platform:process.platform,os:release(),cpu:cpus()[0].model,arch:process.arch,
  baseline:sha(resolve(base,'index.html')), web:sha(resolve(root,'../studio/dist/index.html')),
  desktop:sha(resolve(resources,'app/studio/index.html')), helper:sha(resolve(resources,process.platform==='win32'?'wubl-audio.exe':'wubl-audio')),
};
assert.equal(build.web,build.desktop);
assert.ok(existsSync(executable));

// Cumulative CPU and RSS across descendants of the tested browser or Electron root.
// macOS ps prints CPU time as mm:ss.hh for these short-lived processes.
function sample(pid) {
  if(process.platform!=='darwin')return null;
  const rows=execFileSync('ps',['-axo','pid=,ppid=,rss=,time='],{encoding:'utf8'}).trim().split('\n').map(l=>l.trim().split(/\s+/));
  const ids=new Set([String(pid)]);
  for(let n=0;n<10;n++) for(const [id,parent] of rows) if(ids.has(parent))ids.add(id);
  let rss=0,cpu=0;
  for(const [id,,kb,duration] of rows) if(ids.has(id)){
    rss+=Number(kb)/1024;
    cpu+=duration.split(':').reduce((n,s)=>n*60+Number(s),0);
  }
  return {rss,cpu,now:performance.now()};
}

async function trial(mode,round) {
  const {page,pid,info,version,close,errors}=await launch(mode,{base});
  try {
    await ready(page,16);
    assert.deepEqual(info.viewport,[1440,900]);
    await page.evaluate(()=>{
      const s=window.__wubl;
      s.setMaster(-30); s.setHorizonLock(40); s.seek(56*3840); s.togglePlay();
    });
    await page.waitForTimeout(5000);
    await page.evaluate(()=>window.__wubl.togglePlay());
    await page.waitForTimeout(250);
    const before=sample(pid);
    const dense=await page.evaluate(async()=>{
      const s=window.__wubl, st=s.studio, scheduler=st.scheduler;
      const startX=st.xruns, first=st.audibleFrame, gaps=[], waiting=new Map(), reply=[],margin=[];
      let peak=0,last,events=0,bytes=0;
      const next=scheduler.next,onBlock=st.onBlock;
      scheduler.next=function(){
        const t=performance.now(),p=next.call(this);
        if(p.playing){
          if(last!==undefined)gaps.push(t-last);
          last=t; waiting.set(p.t0,{t,n:0});
          events+=p.notes.reduce((n,a)=>n+a.length,0);
        }
        return p;
      };
      st.onBlock=function(session,m){
        const ret=onBlock.call(this,session,m);
        const row=waiting.get(m.t0);
        if(row&&!st.jobs.has(session.info.track+':'+m.t0)){
          bytes+=4096;
          if(++row.n===8){
            reply.push(performance.now()-row.t);
            margin.push((m.t0-st.audibleFrame)/48);
            waiting.delete(m.t0);
          }
        }
        return ret;
      };
      s.seek(56*3840);s.togglePlay();
      const start=performance.now(),buffers=new Set(),micros=[];
      const diag=st.audio?.diagnostics;
      while(performance.now()-start<20000){
        await new Promise(r=>setTimeout(r,50));
        peak=Math.max(peak,...st.meters.master);
        const d=st.audio?.diagnostics;
        if(d){buffers.add(d.buffer);micros.push(d.maxMicros);}
      }
      const elapsed=performance.now()-start, endFrame=st.audibleFrame, final=st.audio?.diagnostics;
      scheduler.next=next;
      s.togglePlay();
      await new Promise(r=>setTimeout(r,80));
      st.onBlock=onBlock;
      function stats(values){
        values.sort((a,b)=>a-b);
        const q=n=>values[Math.max(0,Math.ceil(values.length*n)-1)];
        return {n:values.length,p05:q(.05),median:q(.5),p95:q(.95),p99:q(.99),max:q(1)};
      }
      return {elapsed,frames:endFrame-first,events,bytes,reply:stats(reply),gaps:stats(gaps),margin:stats(margin),
        incomplete:waiting.size,xruns:st.xruns-startX,peak,streaming:s.devices.filter(d=>d.status==='streaming').length,
        native:diag&&{buffer:[...buffers],workMicros:stats(micros),calls:final.callbacks-diag.callbacks,
          late:final.late-diag.late,dropped:final.dropped-diag.dropped}};
    });
    const after=sample(pid);
    if(before&&after) {
      dense.cpuPct=(after.cpu-before.cpu)*100000/(after.now-before.now);
      dense.rssMiB=after.rss;
    }
    assert.ok(dense.peak>0.001 && dense.streaming===16 && dense.reply.n>1700 && dense.events>500,JSON.stringify(dense));
    if(mode==='desktop')assert.ok(dense.native.calls>0);
    // Keep unmodified baseline counters above. Re-enable its suppressed startup
    // counters only for the separate stall and horizon diagnostics below.
    const stress=await page.evaluate(async baseline=>{
      const s=window.__wubl, st=s.studio;
      const wait=ms=>new Promise(r=>setTimeout(r,ms));
      if(baseline)st.node.port.postMessage({t:'quiet',until:0,reset:true});
      s.seek(56*3840);s.togglePlay();await wait(600);
      const runs=[];
      for(const [lock,stall] of [[40,25],[40,50],[40,100],[20,0],[10,0],[null,100]]){
        s.setHorizonLock(lock);
        await wait(350);
        const start=performance.now(),x=st.xruns;
        while(performance.now()-start<stall){}
        await wait(stall?500:2000);
        runs.push({lock,stall,xruns:st.xruns-x,horizon:s.horizon});
      }
      s.togglePlay();s.setHorizonLock(40);
      return runs;
    },mode==='baseline');
    await starter(page);
    const live=await page.evaluate(async()=>{
      const s=window.__wubl, st=s.studio;
      const wait=ms=>new Promise(r=>setTimeout(r,ms));
      s.track=0;s.setMaster(-18);
      const ctx=st.ctx;
      let observed=0;
      if(ctx){
        const url=URL.createObjectURL(new Blob([`class Probe extends AudioWorkletProcessor {
          last=0;
          process(input) {
            const l=input[0][0],r=input[0][1];
            if(l)for(let i=0;i<l.length;i++) if(Math.max(Math.abs(l[i]),Math.abs(r[i]))>0.001){
              if(currentFrame+i-this.last>4096)this.port.postMessage(currentFrame+i);
              this.last=currentFrame+i;
            }
            return true;
          }
        } registerProcessor('probe',Probe);`],{type:'text/javascript'}));
        await ctx.audioWorklet.addModule(url);URL.revokeObjectURL(url);
        const probe=new AudioWorkletNode(ctx,'probe');
        (st.node??st.audio.node).connect(probe).connect(ctx.destination);
        probe.port.onmessage=e=>{observed=e.data;};
      }
      const onset=()=>ctx?observed:st.audio.diagnostics.onset;
      const handler=st.onAudio?'onAudio':'onWorklet';
      const original=st[handler];
      let lastClock=performance.now();
      st[handler]=function(m){
        if(m.t==='clock')lastClock=performance.now();
        return original.call(this,m);
      };
      await wait(2000);
      const probes=[];
      for(let i=0;i<8;i++){
        const prior=onset(),at=st.audibleFrame,age=performance.now()-lastClock;
        s.noteOn(42,1);await wait(70);s.noteOff(42);await wait(350+i*3);
        probes.push({at,age,onset:onset(),ms:onset()>prior?(onset()-at)/48-age:null});
      }
      st[handler]=original;
      return probes;
    });
    await page.evaluate(()=>window.__wubl.setMaster(0));
    const a=await exportScene(page),b=await exportScene(page);
    assert.equal(a.sha,b.sha);
    assert.deepEqual(errors,[]);
    const data={build,mode,round,info,version,dense,stress,live,exports:[a,b]};
    writeFileSync(resolve(dir,mode+'-'+round+'.json'),JSON.stringify(data,null,2));
    console.log(mode,round,'p95',dense.reply.p95,'xruns',dense.xruns,'onsets',live.filter(x=>x.ms!=null).length,'WAV',a.sha.slice(0,10));
  } finally {await close();}
}

for(let i=0;i<repetitions;i++){
  const order=['baseline','web','desktop'];
  if(i%2)order.reverse();
  for(const mode of order){
    const file=resolve(dir,mode+'-'+i+'.json');
    if(existsSync(file)){
      assert.deepEqual(JSON.parse(readFileSync(file)).build,build,'Use a new directory after changing builds');
      continue;
    }
    await trial(mode,i);
  }
}
