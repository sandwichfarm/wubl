const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { mkdtempSync, writeFileSync, rmSync, mkdirSync } = require('node:fs');
const { once } = require('node:events');
const { get } = require('node:http');
const { serve } = require('../server.cjs');
const { encode, engine, supervise, devices, deviceId } = require('../bridge.cjs');
require('./bridge-routing.cjs');
const RINGS = 73;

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
        audio.send({t:'gains',gains:new Float32Array(RINGS * 2).fill(1),master:1});
        audio.send({t:'expectTracks',mask:[1,...Array(RINGS - 1).fill(0)]});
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
      if(!sent){ sent=true; for(let i=0;i<1000;i++){ audio.send({t:'gains',gains:new Float32Array(RINGS * 2).fill(1),master:1}); audio.send({t:'expectTracks',mask:Array(RINGS).fill(0)}); } }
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

// The studio's blocks at real time: `rings` tracks, 93.75 blocks a second each, from frame `from`.
function stream(audio,rings,from=512*1000){
  const data=new Float32Array(1024), start=Date.now();
  let sent=0;
  const timer=setInterval(()=>{
    const due=Math.floor((Date.now()-start)/1000*93.75);
    for(;sent<due;sent++) for(let track=0;track<rings;track++) audio.send({t:'blk',track,t0:from+512*sent,data});
  },10);
  return ()=>clearInterval(timer);
}

// A build on every core can pause the engine's (normal priority) stdin reader while its real-time clock runs on.
// The 1 MiB backlog limit this replaces killed the engine after ~170 ms of that at 16 rings.
test('a reader paused for a moment is not a dead engine',{timeout:15000,skip:process.platform==='win32'&&'no SIGSTOP on Windows'},async t=>{
  const exe=join(__dirname,'../audio/target/release',process.platform==='win32'?'wubl-audio.exe':'wubl-audio');
  const events=[], logs=[];
  const audio=supervise(exe,true,e=>{ events.push(e); if(e.t==='clock')audio.acknowledge(); },{log:l=>logs.push(l)});
  t.after(()=>audio.stop());
  await audio.ready;
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const end=stream(audio,RINGS);
  t.after(end);
  await sleep(300);
  const pid=audio.pid;
  // 500 ms at 73 rings is ~15 MB unread: past the drop threshold, far past the old limit.
  process.kill(pid,'SIGSTOP');
  await sleep(500);
  process.kill(pid,'SIGCONT');
  await sleep(1500);
  end();
  assert.equal(audio.pid,pid);
  assert.ok(!events.some(e=>e.t==='restarting'||e.t==='error'),JSON.stringify(events.filter(e=>e.t!=='clock'&&e.t!=='meters')));
  assert.ok(logs.some(l=>/dropped \d+ late blocks/.test(l)),logs.join('\n'));
  const n=events.filter(e=>e.t==='clock').length;
  await sleep(300);
  assert.ok(events.filter(e=>e.t==='clock').length>n);
  const meters=events.filter(e=>e.t==='meters').at(-1);
  assert.ok(meters.dropped>0,'dropped blocks reach the meters');
});

// A process whose clock runs on but which never reads its input is stuck all the same.
test('input left unread for the stall time restarts the engine, and says why',{timeout:15000,skip:process.platform==='win32'&&'script engine'},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'wubl deaf '));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const exe=join(dir,'deaf-engine');
  writeFileSync(exe,`#!${process.execPath}
const send=m=>{ const b=Buffer.from(JSON.stringify(m)); const p=Buffer.alloc(b.length+5); p.writeUInt32LE(b.length+1); b.copy(p,5); process.stdout.write(p); };
send({t:'ready',driver:'deaf'});
let frame=0;
setInterval(()=>{ frame+=512; send({t:'clock',frame}); },10);
`,{mode:0o755});
  const events=[], logs=[];
  const audio=supervise(exe,false,e=>{ events.push(e); if(e.t==='clock')audio.acknowledge(); },{stallMs:800,restarts:1,log:l=>logs.push(l)});
  t.after(()=>audio.stop());
  await audio.ready;
  const end=stream(audio,8);
  t.after(end);
  for(let i=0;i<300&&!events.some(e=>e.t==='restarting');i++) await new Promise(r=>setTimeout(r,20));
  end();
  const restarting=events.find(e=>e.t==='restarting');
  assert.ok(restarting,logs.join('\n'));
  assert.match(restarting.message,/unresponsive \(input unread for \d+\.\d s, \d+ KiB queued, 8 rings\)/);
  assert.match(logs[0],/audio failed: Audio process is unresponsive/);
});

const exe=join(__dirname,'../audio/target/release',process.platform==='win32'?'wubl-audio.exe':'wubl-audio');
const waitFor=async(f,what)=>{ for(let i=0;i<400;i++){ const v=f(); if(v) return v; await new Promise(r=>setTimeout(r,20)); } assert.fail('never: '+what); };

test('the sound devices are listed by a run of their own',async()=>{
  const d=await devices(exe,true);
  assert.deepEqual(d.outputs.map(o=>[o.id,o.default]),[['sim-speakers',true],['sim-headset',false],['sim-muted',false]]);
  assert.equal(d.inputs.find(i=>i.bluetooth).name,'Simulated Headset');
  await assert.rejects(devices(join(__dirname,'no-such-engine'),true),/could not be listed/);
  for(const ok of [null,'dev-0123456789abcdef']) assert.ok(deviceId(ok));
  for(const bad of [undefined,'','--help x','a'.repeat(65),3]) assert.ok(!deviceId(bad));
});

test('changing the output keeps the process, the clock and the mix',{timeout:15000},async t=>{
  const events=[], logs=[];
  const audio=supervise(exe,true,e=>{ events.push(e); if(e.t==='clock')audio.acknowledge(); },{output:'sim-headset',log:l=>logs.push(l)});
  t.after(()=>audio.stop());
  await audio.ready;
  const outputs=()=>events.filter(e=>e.t==='output').map(e=>e.output);
  await waitFor(()=>outputs().length===1,'first output');
  assert.equal(outputs()[0].name,'Simulated Headset');
  // Output notifications and clock reports arrive on separate threads. Observe both sides of the switch.
  const before=await waitFor(()=>events.findLast(e=>e.t==='clock'),'clock before changing output');
  const pid=audio.pid;
  // Gains sent before the change still hold after it: the mixer outlives the stream.
  audio.send({t:'gains',gains:new Float32Array(RINGS * 2).fill(1),master:1});
  audio.output('unplugged');
  await waitFor(()=>outputs().length===2,'fallback');
  assert.equal(outputs()[1].name,'Simulated Speakers');
  assert.equal(outputs()[1].missing,true);
  await waitFor(()=>events.findLast(e=>e.t==='clock').frame>before.frame,'clock advances across output change');
  // Sent again until it is heard: a slow machine can be past a single block's time before the block arrives.
  let sent=0;
  await waitFor(()=>{
    if(events.some(e=>e.t==='meters'&&e.master[0]>0.4)) return true;
    const now=events.findLast(e=>e.t==='clock').frame, at=now-now%512+512*20;
    if(at>=sent+1024){ sent=at; audio.send({t:'blk',track:0,t0:at,data:new Float32Array(1024).fill(0.5)}); }
  },'sound after the change');
  assert.equal(audio.pid,pid);
  const all=events.filter(e=>e.t==='clock').map(e=>e.frame);
  assert.ok(all.every((f,i)=>i===0||f>all[i-1]),'the clock never goes back');
  assert.match(logs.join('\n'),/output: Simulated Speakers .*the chosen device is not available/);
  // The choice survives a restart of the process.
  audio.output('sim-muted');
  await waitFor(()=>outputs().length===3,'muted');
  process.kill(audio.pid);
  await waitFor(()=>events.some(e=>e.t==='restarted')&&outputs().length===4,'restart');
  assert.equal(outputs()[3].name,'Simulated Muted Speakers');
  assert.equal(outputs()[3].muted,true);
});

test('RETRY starts an engine that never started',{timeout:15000,skip:process.platform==='win32'&&'script engine'},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'wubl late '));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const late=join(dir,'late-engine');
  const events=[];
  const audio=supervise(late,true,e=>{ events.push(e.t); if(e.t==='clock')audio.acknowledge(); });
  t.after(()=>audio.stop());
  await assert.rejects(audio.ready);
  await waitFor(()=>events.includes('error'),'error');
  writeFileSync(late,`#!/bin/sh\nexec "${exe}" "$@"\n`,{mode:0o755});
  assert.equal(audio.restart(),true);
  await waitFor(()=>events.includes('restarted'),'restarted');
  const n=events.filter(e=>e==='clock').length;
  await waitFor(()=>events.filter(e=>e==='clock').length>n+5,'clock');
});

test('a hidden test run never reaches the system keystore',()=>{
  const main=require('node:fs').readFileSync(join(__dirname,'../main.cjs'),'utf8');
  assert.match(main,/if \(hiddenTest\) app\.commandLine\.appendSwitch\('use-mock-keychain'\)/);
  // safeStorage is named where it is imported and where a real run picks it, nowhere else.
  assert.equal(main.match(/\bsafeStorage\b/g).length,2);
});

test('live listening crosses the native audio bridge as timestamped stereo', { timeout: 10000 }, async t => {
  const done = Promise.withResolvers();
  let at;
  const audio = engine(exe, true, e => {
    if (e.t === 'error') done.reject(new Error(e.message));
    if (e.t === 'clock') {
      audio.acknowledge();
      if (at === undefined) {
        at = Math.ceil(e.target / 512) * 512 + 4096;
        audio.send({ t: 'gains', gains: new Float32Array(RINGS * 2).fill(0.5), master: 0.5 });
        audio.send({ t: 'blk', track: 0, t0: at, data: new Float32Array(1024).fill(0.25) });
        audio.send({ t: 'listen', id: 21, track: null, frame: at, blocks: 1 });
      }
    }
    if (e.t === 'listen') done.resolve(e);
  });
  t.after(() => audio.stop());
  await audio.ready;
  const chunk = await done.promise;
  assert.equal(chunk.id, 21);
  assert.equal(chunk.frame, at);
  assert.equal(chunk.raw, false);
  assert.deepEqual(chunk.data, new Float32Array(1024).fill(0.0625));
});

const nativePolyParams = [0,0,9,0,80,70,25,3,2200,22,40,50,3,420,30,500,6,600,75,420,1,0,40,15];
const nativeStages = [{kind:'poly',params:nativePolyParams},{kind:'fx-saturate',params:[0,6,0,0,0]}];

test('validates bounded native DSP chains and scheduled events', () => {
  const open = {t:'dspOpen',track:3,token:71,stages:nativeStages};
  const note = {kind:'on',t:544,note:60,vel:0.71};
  const block = {t:'dspBlock',track:3,token:71,t0:512,events:[[note],[]]};
  for (const command of [open,block,{t:'dspLive',track:3,token:71,event:{kind:'panic'}},{t:'dspClose',track:3,token:71}]) {
    assert.deepEqual(JSON.parse(encode({...command,untrusted:'discarded'}).subarray(5).toString()),command);
  }
  for (const command of [
    {...open,track:64}, {...open,token:-1}, {...open,stages:[nativeStages[1],nativeStages[0]]},
    {...open,stages:[{kind:'poly',params:[0]}]}, {...block,t0:513}, {...block,events:[[...Array(129).fill(note)]]},
    {...block,events:[[{...note,vel:Infinity}],[]]}, {...block,events:[[{kind:'zone',t:544}],[]]},
    {t:'dspLive',track:3,token:71,event:{kind:'param',id:'cutoff',value:900}},
  ]) assert.equal(encode(command),undefined);
});

test('allows only bounded Poly expression messages and preserves dense event batches', () => {
  const expr = {kind:'data',data:{action:'expression',note:60,bend:0.26,pressure:0.55,slide:-0.58}};
  const m = {t:'dspLive',track:1,token:7,event:expr};
  assert.deepEqual(JSON.parse(encode(m).subarray(5).toString()),m);
  for (const patch of [{action:'other'},{note:NaN},{bend:Infinity},{slide:null},{pressure:'high'}]) {
    assert.equal(encode({...m,event:{...expr,data:{...expr.data,...patch}}}),undefined);
  }
  const block = {t:'dspBlock',track:1,token:7,t0:0,events:[Array.from({length:128},(_,t)=>({...expr,t}))]};
  assert.deepEqual(JSON.parse(encode(block).subarray(5).toString()),block);
  assert.equal(encode({...block,events:[[...block.events[0],{...expr,t:128}]]}),undefined);
});

const nativeDspBinary = process.env.WUBL_TEST_NATIVE_DSP;
test('optional native DSP renders scheduled PCM and reopens after a helper restart', {
  timeout:10000, skip:!nativeDspBinary && 'set WUBL_TEST_NATIVE_DSP to a feature-enabled audio helper',
}, async t => {
  const events = [];
  const waiters = new Set();
  const audio = supervise(nativeDspBinary,true,event => {
    events.push(event);
    if (event.t === 'clock') audio.acknowledge();
    for (const waiter of waiters) {
      if (waiter.match(event)) {
        waiters.delete(waiter);
        waiter.resolve(event);
      }
    }
  },{dsp:true});
  t.after(() => audio.stop());
  const until = match => {
    const received = events.find(match);
    return received ? Promise.resolve(received) : new Promise(resolve => waiters.add({match,resolve}));
  };
  assert.equal(await audio.ready,'simulated');
  const track = 3;
  const run = async (token, minFrame) => {
    audio.send({t:'dspOpen',track,token,stages:nativeStages});
    await until(e => e.t === 'dspReady' && e.track === track && e.token === token);
    const clock = await until(e => e.t === 'clock' && e.frame >= minFrame);
    const at = Math.max(clock.target,events.findLast(e => e.t === 'clock').target) + 2048;
    audio.send({t:'gains',gains:new Float32Array(RINGS * 2).fill(1),master:1});
    audio.send({t:'listen',id:token,track,frame:at,blocks:1});
    audio.send({t:'dspBlock',track,token,t0:at,events:[[{kind:'on',t:at+61,note:65,vel:0.71}],[]]});
    const done = await until(e => e.t === 'dspDone' && e.track === track && e.token === token && e.t0 === at);
    assert.equal(done.ms.length,2);
    assert.ok(done.ms.every(ms => Number.isFinite(ms) && ms > 0));
    const listened = await until(e => e.t === 'listen' && e.id === token);
    assert.equal(listened.frame,at);
    assert.equal(listened.data.findIndex(sample => sample !== 0),2 * (61 + 21));
    audio.send({t:'dspClose',track,token});
    audio.send({t:'dspBlock',track,token,t0:at+512,events:[[],[]]});
    const closed = await until(e => e.t === 'dspFault' && e.track === track && e.token === token);
    assert.match(closed.message,/closed/i);
    return at;
  };
  const at = await run(71,0);
  const pid = audio.pid;
  process.kill(pid);
  const restarted = await until(e => e.t === 'restarted');
  assert.notEqual(audio.pid,pid);
  assert.ok(restarted.frame > at);
  await run(72,restarted.frame);
  assert.equal(events.filter(e => e.t === 'dspDone').length,2);
  assert.ok(!events.some(e => e.t === 'error'));
});

test('Push hands MIDI over in order without opening a renderer command or restarting audio', {timeout:10000}, async t => {
  const events = [];
  const audio = supervise(exe, true, event => {
    if (event.t === 'clock') audio.acknowledge();
    else events.push(event.t);
  });
  t.after(() => audio.stop());
  await audio.ready;
  const pid = audio.pid;
  assert.equal(encode({t:'reservePush',on:true}), undefined);
  await assert.rejects(audio.reservePush('yes'), /Invalid Push/);
  await Promise.all([true, false, true].map(on => audio.reservePush(on)));
  assert.equal(audio.pid, pid);
  assert.ok(!events.includes('reservePush'));
  process.kill(pid);
  await waitFor(() => events.includes('restarted'), 'audio engine restarted');
  await audio.reservePush(false);
  assert.ok(!events.includes('error'));
});

test('only the confirmed main frame can request MIDI, SysEx and Push 2 or 3 USB displays', async () => {
  const { pushAccess } = require('../push.cjs');
  const { EventEmitter } = require('node:events');
  const url = 'http://127.0.0.1:4321/';
  const frame = {url};
  const session = new EventEmitter();
  const contents = {session, mainFrame:frame, getURL:()=>frame.url, isDestroyed:()=>false};
  session.setPermissionRequestHandler = fn => { session.request = fn; };
  session.setPermissionCheckHandler = fn => { session.check = fn; };
  session.setDevicePermissionHandler = fn => { session.device = fn; };
  let consent = false;
  const calls = [];
  const audio = { reservePush: async on => calls.push(on) };
  const push = pushAccess(contents, url, async () => consent);
  function expectAccess(permission, expected, sender = contents, details = {}) {
    const record = {isMainFrame:true, requestingUrl:url, ...details};
    let requested;
    session.request(sender, permission, result => { requested = result; }, record);
    assert.equal(requested, expected, permission);
    assert.equal(session.check(sender, permission, url, record), expected, permission);
  }
  const display = {vendorId:0x2982, productId:0x1967, deviceId:'push2'};
  const third = {vendorId:0x2982, productId:0x1969, deviceId:'push3'};
  const access = {deviceType:'usb',origin:new URL(url).origin,device:display};
  function choose(deviceList, from = frame) {
    let answer = 'no callback';
    session.emit('select-usb-device', {preventDefault(){}}, {frame:from,deviceList}, id => { answer = id; });
    return answer;
  }
  expectAccess('midiSysex', false);
  await assert.rejects(push.reserve(audio, true), /declined/);
  assert.deepEqual(calls, []);
  assert.equal(choose([display]), undefined);
  consent = true;
  await push.reserve(audio, true);
  assert.deepEqual(calls, [true]);
  for (const permission of ['midi', 'midiSysex', 'usb']) {
    expectAccess(permission, true);
    expectAccess(permission, false, null);
    expectAccess(permission, false, {...contents});
    expectAccess(permission, false, contents, {isMainFrame:false});
    expectAccess(permission, false, contents, {requestingUrl:'https://example.org/'});
    assert.equal(session.check(contents, permission, 'https://example.org/', {isMainFrame:true, requestingUrl:url}), false);
  }
  for (const permission of ['media', 'clipboard-read', 'notifications', 'hid', 'serial']) expectAccess(permission, false);
  assert.equal(session.device(access), false);
  assert.equal(choose([{...display, vendorId:1}, display]), 'push2');
  assert.equal(session.device(access), true);
  assert.equal(session.device({...access, deviceType:'hid'}), false);
  assert.equal(session.device({...access, origin:'https://example.org'}), false);
  assert.equal(session.device({...access, device:{...display,deviceId:'other'}}), false);
  session.emit('usb-device-revoked', {}, access);
  assert.equal(session.device(access), false);
  assert.equal(choose([{...display, productId:1}]), undefined);
  assert.equal(choose([display, display]), undefined);
  assert.equal(choose([display, third]), undefined);
  assert.equal(choose([third, {...third, deviceId:'second'}]), undefined);
  assert.equal(choose([third]), 'push3');
  assert.equal(session.device({...access, device:third}), true);
  assert.equal(session.device({...access, device:{...display, deviceId:'push3'}}), false);
  assert.equal(session.device(access), false);
  assert.equal(choose([display], {...frame}), undefined);
  assert.equal(choose([display], null), undefined);
  assert.equal(choose([display]), 'push2');
  await push.reserve(audio, false);
  assert.equal(session.device(access), false);
  expectAccess('midi', false);
  assert.deepEqual(calls, [true,false]);
  const stale = push.reserve(audio, true);
  push.reset();
  await assert.rejects(stale, /closed/);
  assert.deepEqual(calls, [true,false]);
});
