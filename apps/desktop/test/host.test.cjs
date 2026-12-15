const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { mkdtempSync, writeFileSync, rmSync, mkdirSync } = require('node:fs');
const { once } = require('node:events');
const { get } = require('node:http');
const { serve } = require('../server.cjs');
const { encode, engine } = require('../bridge.cjs');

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
