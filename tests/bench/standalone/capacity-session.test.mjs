import assert from 'node:assert/strict';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WorkletProbe } from './web/bench-port.mjs';
import { scratch } from './web/fixture.mjs';
import { playbackWindow } from '../sweep/playback-window.mjs';
import { setupObservation, sealAdmission, startObservation, boundary, endObservation, finishObservation,
  abandonedObservation } from './capacity-session.mjs';

function setEnv(t,key,value) {
  const prior = process.env[key];
  process.env[key] = value;
  t.after(() => {
    if (prior === undefined) delete process.env[key];
    else process.env[key] = prior;
  });
}

// Observe browser functions as their actual module exports. The Web collector
// uses a separate context because it transfers real ports to the mock mixer.
async function direct(env,fn,value) {
  const keys = ['window','requestAnimationFrame','cancelAnimationFrame'];
  for (const key of keys) globalThis[key] = env[key];
  try { return await fn(value); }
  finally { for (const key of keys) delete globalThis[key]; }
}

function pageFixture() {
  const meter = new WorkletProbe();
  const port = { now:0, postMessage(input,transfer) { meter.command(structuredClone(input,{transfer}),port.now); } };
  const ctx = {sampleRate:48000, state:'running', currentTime:0};
  const info = {instanceId:'track-i', track:0, slot:0, kind:'poly', status:'streaming'};
  const handle = {__benchChannel:'local', hash:'a'.repeat(64), processingWorkerHash:'b'.repeat(64)};
  const devices = new Map([[info.instanceId,{info,handle,outstanding:0}]]);
  const studio = { devices, plan:{direct:[true]}, ctx, audibleFrame:0, jobs:new Set(),
    scheduler:{frontier:0}, skippedBlocks:0, xruns:0, lostBlocks:0,
    subscribe(fn) { this.notify = fn; return () => { delete this.notify; }; },
    performanceReport:{reduced:0, fps:60}, audio:{diagnostics:{lost:0,late:0,dropped:0,callbacks:5}},
    meters:{master:[.2,.3]}, horizonLock:40,
  };
  const host = { studio, devices:[info] };
  let frames = 0;
  const env = createContext({
    performance, clearTimeout, setTimeout, MessageChannel, __wubl:host, __wublWebSink:{ctx,port},
    __clockProof:{mark() {}}, __wublProbe:{pause() {}, startupSkipped:0},
    requestAnimationFrame(callback) {
      if (++frames < 3) queueMicrotask(() => callback(frames*16));
      return frames;
    },
    cancelAnimationFrame() {},
  });
  env.window = env;
  const page = {
    async evaluate(fn, value) {
      if (['configure','collectWindow'].includes(fn.name)) return direct(env,fn,value);
      env.arg = value;
      const script = typeof fn === 'string' ? fn : '('+String(fn)+')(arg)';
      return structuredClone(await runInContext(script,env));
    },
  };
  const calls = [];
  const session = {page,mark:(name,context) => calls.push({name,context})};
  return { session, calls, env, meter, port, studio };
}

async function fixture(t,native=false) {
  const dir = await scratch(t);
  setEnv(t,'TARGET',native ? 'desktop' : 'browser');
  setEnv(t,'FLOW_MATRIX','1');
  setEnv(t,'ARM','A');
  setEnv(t,'FLOW_RELAY','0');
  if (native) setEnv(t,'FLOW_NATIVE_OBSERVER',join(dir,'native'));
  const app = pageFixture();
  const options = { arm:'A', fixture:'input', seconds:1, workerMode:'main', count:1, dir, t15:true };
  await setupObservation(app.session,options);
  app.studio.notify();
  return { ...app, dir, options };
}

function submit({env, studio}, t0) {
  const g = env.__flowGraph;
  const s = studio.devices.get('track-i');
  g.plan({ playing:true, t0, frames:512, notes:[] }, studio);
  for (const stage of [32,1,2,4,8,16]) g.slot(s,t0,stage);
  g.submit(0,t0);
}

function output(app) {
  const { port, meter, studio } = app;
  const silence = new Float32Array(128);
  const control = { n:1, gains:new Float32Array(146).fill(1), master:1,
    direct:[1], expecting:[1], quietUntil:0 };
  submit(app,port.now);
  meter.log.admit(0,port.now,512,port.now,0);
  for (let i=0; i<4; i++) {
    meter.begin(control.gains);
    meter.track(0,128,0,null,0);
    meter.legacy(control,port.now,silence,silence);
    port.now += 128;
  }
  studio.audibleFrame = port.now;
  studio.ctx.currentTime = port.now/48000;
}

test('real Web observer through launch, T+15 marker, cold and reused mount, drain and sealed replay', async t => {
  const app = await fixture(t);
  const { session, env, calls, dir } = app;
  env.__flowTrial.planned(['track-i']);
  await startObservation(session);
  assert.throws(() => env.__flowTrial.seal(), /Double/);
  await assert.rejects(boundary(session,'steady-start'),/phase/);
  for (const phase of ['play','steady-start','steady-end']) {
    await boundary(session,phase);
    for (let n=0; n<64; n++) output(app);
  }
  await boundary(session,'drain-end');
  await endObservation(session);
  const observation = await finishObservation(session);
  const raw = JSON.parse(await readFile(join(dir,'graph.json'),'utf8'));
  assert.equal(raw.receipt.quanta,768);
  assert.equal(observation.pcm.intentionalWarmup,true);
  assert.ok(observation.initialStageMs.admission >= 0);
  assert.equal(observation.firstEnqueue.consumerCursor,0);
  assert.equal(observation.firstEnqueueMs,null);
  assert.equal(observation.consumedFrames,64*512);
  assert.equal(observation.placement.qualified,false,'unrequested worker is flagged');
  assert.equal(raw.admission.records[0].reused,true);
  assert.equal(raw.admission.pins[0].index,0);
  assert.deepEqual(calls.map(c=>c.name),['play','steady-start','steady-end','drain-end']);
  assert.ok(calls.every(c => Number.isFinite(c.context.nodeMs)));
  assert.equal(calls[1].context.t15,true);
  assert.equal(calls[1].context.frame,64*512);
  assert.equal(calls[2].context.frame,2*64*512);
  await abandonedObservation(session,'already closed');
});

function journal() {
  // One complete 128-frame quantum. Admission and rejection both precede
  // the output. A truncated launch must never qualify as a full run.
  const chunks = [];
  const byte = n => chunks.push(Buffer.of(n));
  const uint = n => { const b=Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); chunks.push(b); };
  byte(1);
  for (const value of [0,0,BigInt(Date.now())*1000000n,0,0,0,1,0]) uint(value);
  for (const status of [0,5]) {
    byte(status);
    byte(0);
    for (const field of [0,1,0,0,0]) uint(field);
  }
  byte(255);
  for (const field of [128,0,0,0,0,40,40,0,0,0,0,0]) uint(field);
  chunks.push(Buffer.alloc(4*12+4));
  byte(1);
  chunks.push(Buffer.alloc(146*4));
  byte(255);
  chunks.push(Buffer.alloc(2+4+256*4+8));
  const packet = Buffer.concat([Buffer.alloc(4),...chunks]);
  packet.writeUInt32LE(packet.length);
  return Buffer.concat([Buffer.from('WVOBS003'+'a'.repeat(64)),packet]);
}

test('native driver stops its resource mark independently and preserves a partial capture', async t => {
  const app = await fixture(t,true);
  const {session,calls,dir} = app;
  await startObservation(session);
  await boundary(session,'play');
  submit(app,0);
  const started = {xruns:0,lost:0,nativeLost:0,late:0,dropped:0};
  const measured = await playbackWindow(session,{secs:.02,started},true);
  assert.ok(measured.frames===2 && measured.peak===.3);
  assert.equal(measured.native.callbacks,0);
  await boundary(session,'drain-end');
  await endObservation(session);
  assert.equal(calls[2].name,'steady-end');
  await writeFile(join(dir,'native.5.bin'),journal());
  const row = await finishObservation(session);
  assert.equal(row.coverageComplete,false);
  assert.equal(row.cleanFromStart,false);
  await assert.rejects(readFile(join(dir,'native.5.bin')),/ENOENT/);
  assert.equal((await playbackWindow(session,{secs:.006,started},false)).peak,.3);
});

test('native launch without Play keeps a bounded diagnostic and removes only a valid spool', async t => {
  const {dir,session} = await fixture(t,true);
  await writeFile(join(dir,'native.17.bin'),journal());
  const initial = await sealAdmission(session);
  assert.equal((await sealAdmission(session)),initial);
  await abandonedObservation(session,'readiness failed');
  const summary = JSON.parse(await readFile(join(dir,'native-aborted.json'),'utf8'));
  assert.equal(summary.admission.records[0].status,'streaming');
  assert.equal(summary.admitted,1);
  assert.equal(summary.rejected,1);
  assert.equal(summary.ranPlayback,false);
  assert.equal(summary.gainEvents,1);
  assert.equal(summary.signal,0);
  await assert.rejects(readFile(join(dir,'native.17.bin')),/ENOENT/);
});

test('unreadable private capture retains filename-free failure evidence with digest', async t => {
  const {dir,session} = await fixture(t,true);
  await writeFile(join(dir,'native.99.bin'),'broken');
  await writeFile(join(dir,'native.person.bin'),'unrelated');
  await assert.rejects(abandonedObservation(session,'startup failed'), /header/);
  const failure = JSON.parse(await readFile(join(dir,'graph-failed.json'),'utf8'));
  assert.equal(failure.files.length,1);
  assert.equal(failure.files[0].bytes,6);
  assert.match(failure.files[0].sha256,/^[a-f0-9]{64}$/);
  assert.equal(await readFile(join(dir,'native.99.bin'),'utf8'),'broken');
});

test('relay requires the matching launch and every armed session must drain', async t => {
  const { session, options, dir } = await fixture(t);
  await assert.rejects(setupObservation(pageFixture().session,{...options,arm:'R'}),/Relay/);
  await assert.rejects(finishObservation(session),/drain/);
  const failure = JSON.parse(await readFile(join(dir,'graph-failed.json'),'utf8'));
  assert.equal(failure.config.arm,'A');
  assert.deepEqual(failure.files,[]);
});

test('default policy follows production and only declared placement controls override the threshold', async t => {
  for (const [workerMode,wanted] of [['policy',undefined],['main',Infinity],['force-four',16]]) {
    const { env, session, studio } = pageFixture();
    await setupObservation(session,{ arm:'I', workerMode, fixture:'chains', count:1, seconds:15, dir:await scratch(t) });
    assert.equal(env.__flowTrial.alternate,wanted);
    assert.ok(Object.isFrozen(env.__flowTrial));
    studio.notify();
    const reused = await sealAdmission(session);
    assert.equal(reused.readyMs,null);
    assert.equal(reused.records[0].reused,true);
  }
});
