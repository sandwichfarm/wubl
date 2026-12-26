import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { config, events } from './fixture.mjs';
import { freshProfile, silentAudio, withStudio } from './browser.mjs';
import { exportScene, liveWindow, scene } from './scene.mjs';
import { inspect, workbench } from './workbench.mjs';
import { layoutProof } from '../standalone/chains.mjs';
import { installFixture } from './test-studio.mjs';

async function fixture(t) {
  class Context {
    constructor({sampleRate,sinkId}) {
      this.sampleRate = sampleRate;
      this.sink = sinkId;
      this.destination = {channelCount:2};
    }
    get sinkId() { return this.sink; }
    async resume() { this.state='running'; }
    async close() { this.state='closed'; }
  }
  globalThis.window = {AudioContext:Context,webkitAudioContext:Context};
  silentAudio();
  globalThis.AudioContext = window.AudioContext;
  t.after(() => { delete globalThis.window; delete globalThis.AudioContext; });
  await installFixture();
  const s = window.__wubl;
  s.replaceProject(s.project);
  s.studio.horizonLock = config.horizonMs;
  const released = [];
  const page = {
    evaluate:(fn,args) => fn(args),
    async evaluateHandle(fn,args) {
      return {...await fn(args),dispose:() => released.push(true)};
    },
    async waitForFunction(fn,args) { assert.ok(fn(args)); },
  };
  return {page,s,released};
}

test('the frozen INC and both FLOW projections use the same event, reset and initialization sequence', async t=>{
  const {page,s} = await fixture(t);
  const pin = await inspect(page), legacy = await inspect(page,true);
  const sampleConfig = {...config,blocks:3,warm:2};
  for (const inc of [true,false]) {
    const input = {
      config:sampleConfig,events:events.slice(0,3),
      pins:inc ? [null,null] : [pin.acid.pin,pin['acid-wasm'].pin],
      incHash:inc ? legacy.acid.sha256 : undefined,
    };
    const compared = await workbench({...input,compare:true});
    const batches = await workbench(input);
    assert.deepEqual([compared.different,compared.samples,batches.rounds.length],[0,3072,3]);
  }
  assert.equal(s.studio.closed,8);
  assert.equal(s.studio.resets,16);
  assert.equal(s.studio.ctx.sinkId.type,'none');
});

test('wrong source bytes and missing processor pins are rejected before any batch', async t=>{
  const {page,s} = await fixture(t);
  const pin = s.builtinPin('acid','iframe');
  const input = { config,events,pins:[pin,pin] };
  await assert.rejects(workbench({...input,incHash:pin.hash}),/INC source changed/);
  const resolve = s.moduleBytes.bind(s);
  s.moduleBytes = (kind,pin) => ({...resolve(kind,pin),hash:'1'.repeat(64),address:'missing'});
  await assert.rejects(inspect(page,true),/expected the original/i);
  await assert.rejects(inspect(page),/disagrees/);
  await assert.rejects(workbench(input),/Workbench source changed/);
  s.builtinPin = () => null;
  await assert.rejects(inspect(page),/Missing Acid pin/);
});

test('a short reply or nonfinite PCM cannot masquerade as a valid complete batch', async t=>{
  const {s} = await fixture(t);
  const pin = s.builtinPin('acid','iframe');
  const input = {config:{...config,warm:0,blocks:1},events,pins:[pin,pin]};
  const driver = s.studio.benchDriver;
  s.studio.benchDriver = src => ({...driver(src),render:()=>({pcm:new Float32Array(2)})});
  await assert.rejects(workbench(input),/Incomplete Workbench reply/);
  await assert.rejects(workbench({...input,compare:true}),/stereo Float32/);
  s.studio.benchDriver = src => ({...driver(src),render:()=>({pcm:new Float32Array(1024).fill(NaN)})});
  await assert.rejects(workbench({...input,compare:true}),/Non-finite PCM/);
  assert.equal(s.studio.closed,6);
});

test('the first and second render are both retained until all scene validation is complete', async t=>{
  const {page,s,released} = await fixture(t);
  const row = {arm:'A',count:8,projection:'iframe'},marks=[];
  await scene(page,row,layoutProof,phase=>marks.push(phase));
  assert.deepEqual(marks,['admitted','live-start','live-end','export-1-start',
    'export-1-end','export-2-start','export-2-end']);
  assert.equal(row.exportFrames,192000);
  assert.equal(row.minBlocks,375);
  assert.equal(row.liveXruns,8);
  assert.equal(released.length,2);
  s.studio.corrupt = true;
  await assert.rejects(exportScene(page,config),/non-repeatable/);
  s.studio.renderBuffers = () => ({skipped:['a']});
  await assert.rejects(exportScene(page,config),/Incomplete stereo/);
  assert.equal(released.length,6);
});

test('pinned processing uses the identical live scene and validates the mounted artifact',async t=>{
  const {page} = await fixture(t);
  const row = {arm:'D',count:1,projection:'iframe'};
  await scene(page,row,layoutProof);
  assert.equal(row.placements[0].mounted.projection,'iframe');
  assert.equal(row.placements[0].mounted.hash,row.placements[0].artifactHash);
});

test('no running clock, incomplete mixer counters or a non-streaming graph fails live evidence', async t=>{
  const {s} = await fixture(t);
  s.devices = [{id:1}];
  const options = {count:1,config};
  await assert.rejects(liveWindow({...options,count:2}),/Unexpected Studio/);
  await assert.rejects(liveWindow(options),/Incomplete live/);
  s.studio.audibleFrame = 0;
  s.tick = port => {
    for (const frame of [144000,336000]) port.dispatchEvent(new MessageEvent('message',{
      data:{t:'meters',frame,peaks:[.25],starved:[Number(frame===144000)]},
    }));
  };
  await assert.rejects(liveWindow(options),/Missing or reset/);
  s.tick = () => undefined;
  t.mock.method(globalThis,'setTimeout',fn=>queueMicrotask(fn));
  await assert.rejects(liveWindow(options),/Silent mixer stalled/);
});

test('the muted browser wrapper refuses unsupported or changed sinks',async t=>{
  const {s} = await fixture(t);
  s.studio.ctx.sink = {type:'default'};
  await assert.rejects(s.studio.ctx.setSinkId(),/sink changed/);
  window.AudioContext = class {};
  silentAudio();
  assert.throws(()=>new window.AudioContext(),/silent Chromium sink/);
  window.AudioContext = class { get sinkId(){ return null; } close(){ return Promise.resolve(); } };
  silentAudio();
  assert.throws(()=>new window.AudioContext(),/unavailable/);
  delete window.AudioContext;
  silentAudio();
  assert.equal(window.AudioContext,undefined);
});

test('attach the process recorder before navigation and release it after context teardown or abort',async t=>{
  const {page,s} = await fixture(t);
  const workDir = mkdtempSync(join(tmpdir(),'acid-record-'));
  t.after(() => rmSync(workDir,{recursive:true,force:true}));
  writeFileSync(join(workDir,'index.html'),'<!doctype html>');
  const calls = [], abort = new AbortController();
  s.devices = Array(7).fill({status:'streaming'});
  const browser = {
    close:() => calls.push('browser-end'),
    newContext:() => ({
      route() {},routeWebSocket() {},addInitScript() {},
      newPage:() => ({
        ...page,on(){},goto(){ calls.push('goto'); }, keyboard:{press(){}},
        locator:() => ({getAttribute:()=>'/studio.js'}),
      }),
      close:() => calls.push('context-end'),
    }),
  };
  const launch = () => ({
    browser,attach:()=>calls.push('attach'),mark:name=>calls.push(name),close:()=>calls.push('session-end'),
  });
  await withStudio({dist:workDir,workDir,signal:abort.signal,launch},session =>
    freshProfile(session,async (p,build)=>{
      assert.equal(build,'/studio.js');
      calls.push('profile');
      abort.abort();
    }));
  assert.deepEqual(calls,['attach','goto','ready','profile','browser-end','context-end','session-end']);
  await withStudio({dist:workDir,workDir,signal:AbortSignal.timeout(10000),launch:()=>({browser})},
    () => calls.push('plain'));
  assert.deepEqual(calls.slice(-2),['plain','browser-end']);
});
