const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { mkdtempSync, writeFileSync, rmSync, mkdirSync } = require('node:fs');
const { once } = require('node:events');
const { get } = require('node:http');
const { serve } = require('../server.cjs');
const { encode, engine, supervise } = require('../bridge.cjs');

test('only allowlisted static assets on the saved origin', async t => {
  const profile = mkdtempSync(join(tmpdir(),'wubl port '));
  t.after(() => rmSync(profile,{recursive:true,force:true}));
  const assets = join(profile,'assets');
  mkdirSync(assets);
  writeFileSync(join(assets,'index.html'),'studio');
  writeFileSync(join(assets,'else.txt'),'private');
  const first = await serve(assets,profile);
  t.after(()=>first.close());
  assert.equal(await (await fetch(first.origin)).text(),'studio');
  assert.equal((await fetch(first.origin,{method:'POST'})).status,404);
  assert.equal((await fetch(first.origin+'/else.txt')).status,404);
  assert.equal((await fetch(first.origin+'/%2E%2E%2Fstudio-port')).status,404);
  const badHost = get(first.origin,{headers:{Host:'example.org'}});
  const [res] = await once(badHost,'response');
  res.resume();
  assert.equal(res.statusCode,404);
  await assert.rejects(serve(assets,profile),{code:'EADDRINUSE'});
  first.close();
  const next=await serve(assets,profile);
  assert.equal(first.origin,next.origin);
  next.close();
});

test('reject invalid IPC before touching the native process',()=>{
  const block={t:'blk',track:0,t0:512,data:new Float32Array(1024)};
  assert.equal(encode(block).length,4110);
  for(const m of [{t:'input',arm:true},{t:'custom'},{t:'gains',gains:[],master:5},
    {...block,t0:1},{...block,track:41},{t:"gains",gains:new Float32Array(16),master:1},{...block,data:new Float32Array(512)},
    {...block,data:new Float32Array(1024).fill(NaN)},{t:'click',at:-1},{t:'quiet',until:Infinity}])
    assert.equal(encode(m),undefined);
});

test('binary round trip, native impulse at its timestamp, gap detection and exit',{timeout:10000},async t=>{
  const exe=join(__dirname,'../audio/target/release',process.platform==='win32'?'wubl-audio.exe':'wubl-audio');
  const done=Promise.withResolvers();
  let at;
  const audio=engine(exe,true,e=>{
    if(e.t==='error')done.reject(new Error(e.message));
    if(e.t==='clock'){
      audio.acknowledge();
      if(!at){
        at=e.target+2048;
        const data=new Float32Array(1024);
        data[60]=0.5;
        audio.send({t:'gains',gains:new Float32Array(82).fill(1),master:1});
        audio.send({t:'expectTracks',mask:[1,...Array(40).fill(0)]});
        audio.send({t:'quiet',until:at,reset:true});
        audio.send({t:'blk',track:0,t0:at,data});
      }
    }
    if(e.t==='meters'&&at&&e.frame>at+1024)done.resolve(e);
  });
  t.after(()=>audio.stop());
  assert.equal(await audio.ready,'simulated');
  const r=await done.promise;
  assert.equal(r.onset,at+30);
  assert.ok(r.starved[0]>0 && r.starved.slice(1).every(n=>n===0));
  assert.equal(r.dropped,0);
  audio.stop();
  for(let i=0;i<50;i++){
    try { process.kill(audio.pid,0); } catch (e) { if(e.code==='ESRCH') return; throw e; }
    await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.fail('audio child survived shutdown');
});

test('loss of the audio helper reaches the UI as a failure',{timeout:10000},async t=>{
  const exe=join(__dirname,'../audio/target/release',process.platform==='win32'?'wubl-audio.exe':'wubl-audio');
  const failure=Promise.withResolvers();
  const audio=engine(exe,true,e=>{
    if(e.t==='error')failure.resolve(e.message);
  });
  t.after(()=>audio.stop());
  await audio.ready;
  process.kill(audio.pid);
  assert.match(await failure.promise,/closed/i);
  await assert.rejects(audio.input(true),/unavailable/);
});

test('a burst of edits no longer ends the audio engine',{timeout:10000},async t=>{
  const exe=join(__dirname,'../audio/target/release',process.platform==='win32'?'wubl-audio.exe':'wubl-audio');
  const errors=[];
  let sent=false, after=0;
  const settled=Promise.withResolvers();
  const audio=engine(exe,true,e=>{
    if(e.t==='error')errors.push(e.message);
    if(e.t==='clock'){
      audio.acknowledge();
      // Two state commands per edit, a thousand edits in one tick: the queue used to hold 256 and then exit.
      if(!sent){ sent=true; for(let i=0;i<1000;i++){ audio.send({t:'gains',gains:new Float32Array(82).fill(1),master:1}); audio.send({t:'expectTracks',mask:Array(41).fill(0)}); } }
      else if(++after>50) settled.resolve();
    }
  });
  t.after(()=>audio.stop());
  await audio.ready;
  await settled.promise;
  assert.deepEqual(errors,[]);
});

test('a failed engine restarts with its clock carried on',{timeout:15000},async t=>{
  const exe=join(__dirname,'../audio/target/release',process.platform==='win32'?'wubl-audio.exe':'wubl-audio');
  const events=[], lines=[];
  let last=0;
  const restarted=Promise.withResolvers();
  const audio=supervise(exe,true,e=>{
    events.push(e.t);
    if(e.t==='clock'){ audio.acknowledge(); if(events.includes('restarted')){ assert.ok(e.frame>=last,`clock went back: ${e.frame} < ${last}`); restarted.resolve(e.frame); } else last=e.frame; }
  },{log:l=>lines.push(l)});
  t.after(()=>audio.stop());
  await audio.ready;
  while(last<48000) await new Promise(r=>setTimeout(r,20));
  const old=audio.pid;
  process.kill(old);
  const frame=await restarted.promise;
  assert.notEqual(audio.pid,old);
  assert.ok(frame>last);
  assert.ok(!events.includes('error'));
  assert.ok(events.indexOf('restarting')<events.indexOf('restarted'));
  assert.match(lines.join('\n'),/audio failed: Audio process closed/);
  assert.match(lines.join('\n'),/audio restarted at frame/);
});

test('a stalled clock restarts; repeated failures give up; RETRY starts it again',{timeout:20000,skip:process.platform==='win32'&&'no SIGSTOP on Windows'},async t=>{
  const exe=join(__dirname,'../audio/target/release',process.platform==='win32'?'wubl-audio.exe':'wubl-audio');
  const events=[];
  const audio=supervise(exe,true,e=>{ events.push(e); if(e.t==='clock')audio.acknowledge(); },{restarts:1,stallMs:600});
  t.after(()=>audio.stop());
  await audio.ready;
  const until=async(f)=>{ for(let i=0;i<400&&!f();i++) await new Promise(r=>setTimeout(r,20)); assert.ok(f()); };
  process.kill(audio.pid,'SIGSTOP');
  await until(()=>events.some(e=>e.t==='restarted'));
  assert.match(events.find(e=>e.t==='restarting').message,/clock stopped/);
  process.kill(audio.pid);
  await until(()=>events.some(e=>e.t==='error'));
  assert.equal(audio.pid,undefined);
  assert.equal(audio.restart(),true);
  await until(()=>events.filter(e=>e.t==='restarted').length===2);
  const n=events.filter(e=>e.t==='clock').length;
  await until(()=>events.filter(e=>e.t==='clock').length>n+5);
});

test('a late watchdog tick (sleep, a blocked main thread) is not a stall',{timeout:10000},async t=>{
  const exe=join(__dirname,'../audio/target/release',process.platform==='win32'?'wubl-audio.exe':'wubl-audio');
  const events=[];
  const audio=supervise(exe,true,e=>{ events.push(e.t); if(e.t==='clock')audio.acknowledge(); },{stallMs:600});
  t.after(()=>audio.stop());
  await audio.ready;
  // Block this thread for 2 s: no clock is read, and the watchdog's next tick is late.
  const until=Date.now()+2000; while(Date.now()<until);
  await new Promise(r=>setTimeout(r,1500));
  assert.ok(!events.includes('restarting'),events.join(' '));
});
