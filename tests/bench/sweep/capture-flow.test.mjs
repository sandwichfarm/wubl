import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {transform} from 'esbuild';
import {installCaptureFlow,validCaptureFlow,installInputSteps,validInputSteps} from './capture-flow.mjs';

const source=new URL('../../../packages/engine/src/sidechain.ts',import.meta.url);
const {code}=await transform(await readFile(source,'utf8'),{loader:'ts',format:'esm'});
const {LiveFifo}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));

function start(t,native=false) {
  const liveFifo=new LiveFifo(4*512,16*512);
  const studio={liveFifo,audio:{native},audibleFrame:0,ctx:{currentTime:0}};
  globalThis.window={__wubl:{studio}};
  t.after(()=>{delete globalThis.window;});
  let now=0;
  t.mock.method(performance,'now',()=>now);
  const chunk=i=>new Float32Array(1024).fill(i/128);
  const tick=i=>{
    studio.ctx.currentTime=i*512/48000;
    studio.audibleFrame=i*512-128;
    now=studio.ctx.currentTime*1000;
    liveFifo.push(chunk(i));
  };
  for (let i=0;i<3;i++) tick(i);
  return {liveFifo,studio,chunk,tick};
}

test('the live input probe verifies both channels through repeated reads and ring wraps', t=>{
  const {liveFifo,chunk,tick}=start(t);
  const {push,take}=liveFifo;
  installCaptureFlow();
  const scratch=new Float32Array(1024);
  for (let i=3;i<104;i++) {
    tick(i);
    const t0=(i+5)*512;
    assert.deepEqual(liveFifo.take(t0,512,scratch),chunk(i-3));
    assert.equal(liveFifo.take(t0,512),scratch);
  }
  const r=window.__captureFlow.finish();
  assert.ok(validCaptureFlow(r));
  assert.equal(r.duplicates,101);
  assert.equal(r.maxBurst,1);
  assert.equal(r.startingFrames,1536);
  assert.equal(r.endingFrames,1536);
  for (const change of [{endingFrames:0},{startingFrames:1024},{arrivals:102},{reads:102},{discontinuities:1}]) {
    assert.equal(validCaptureFlow({...r,...change}),false);
  }
  assert.equal(r.fifoMs.n,98);
  // Dropping one timestamp still clears the throughput floor and leaves
  // the block counters balanced, but breaks coverage of the actual reads.
  assert.equal(validCaptureFlow({...r,fifoMs:{...r.fifoMs,n:97},toScheduledFrameMs:{...r.toScheduledFrameMs,n:97}}),false);
  assert.equal(r.fifoMs.p50,32);
  assert.equal(r.toScheduledFrameMs.p50,8*512/48);
  assert.equal(liveFifo.push,push);
  assert.equal(liveFifo.take,take);
  assert.equal(window.__captureFlow,undefined);
});

test('native clock observations detect changed PCM, empty reads and a replaced FIFO', t=>{
  const {liveFifo,studio,tick}=start(t,true);
  const take=liveFifo.take;
  liveFifo.take=function(...args) {
    const pcm=take.apply(this,args);
    if (pcm) pcm[1023]+=.02;
    return pcm;
  };
  installCaptureFlow();
  for (let i=3;i<10;i++) { tick(i); liveFifo.take((i+5)*512,512); }
  for (let i=15;i<19;i++) liveFifo.take(i*512,512);
  studio.liveFifo=null;
  const r=window.__captureFlow.finish();
  assert.equal(r.toScheduledFrameMs.min,(8*512+128)/48);
  assert.equal(r.different,7);
  assert.equal(r.empty,1);
  assert.equal(r.invalid,1);
  assert.equal(validCaptureFlow(r),false);
  assert.equal(validCaptureFlow({...r,different:0,empty:0,invalid:0,reads:0}),false);
});

test('counts distinct burst reads and time gaps even when the FIFO balances',t=>{
  const {liveFifo,tick}=start(t);
  installCaptureFlow();
  for(let i=3;i<104;i++) { tick(i); liveFifo.take((i+5)*512,512); }
  liveFifo.take(109*512,512);
  liveFifo.take(109*512,512);
  liveFifo.take(111*512,512);
  const r=window.__captureFlow.finish();
  assert.equal(r.maxBurst,3);
  assert.equal(r.discontinuities,1);
  assert.equal(r.endingFrames,512);
  assert.equal(validCaptureFlow(r),false);
  assert.ok(validCaptureFlow({...r,discontinuities:0}));
});

test('three staggered pressure decisions pass through the real policy and leave manual settings alone', t=>{
  const {studio}=start(t);
  const original={update:() => 30};
  const policy=Object.create(original);
  studio.governor={horizonPolicy:policy};
  studio.horizonMs=40;
  let time=0;
  performance.now.mock.mockImplementation(()=>time);
  installInputSteps();
  assert.throws(()=>installInputSteps(),/idle governor/);
  const sample=locked=>policy.update({horizon:studio.horizonMs,locked},512/48);
  for (const ms of [2000,4500,7000]) {
    time=ms-1;
    assert.equal(sample(false),30);
    time=ms;
    assert.throws(()=>sample(true),/unlocked/);
    assert.equal(sample(false),50);
  }
  time=11000;
  assert.equal(sample(false),30);
  const steps=window.__inputSteps();
  assert.equal(validInputSteps(steps),true);
  assert.equal(validInputSteps({...steps,changes:steps.changes.slice(0,2)}),false);
  steps.changes[1].ms--;
  assert.equal(validInputSteps(steps),false);
  assert.equal(Object.hasOwn(policy,'update'),false);
  assert.equal(window.__inputSteps,undefined);
});
