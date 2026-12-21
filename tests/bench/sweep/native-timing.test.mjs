import {test} from 'node:test';
import assert from 'node:assert/strict';
import {installNativeTiming,nativeTimingStatus} from './native-timing.mjs';

function fixture(initial = {callbacks:10,overBudgetCallbacks:0}) {
  const previous = Object.getOwnPropertyDescriptor(globalThis,'window');
  const seen=[];
  const st={audio:{native:true,diagnostics:initial},output:{rate:48000},onAudio:m=>seen.push(m)};
  Object.defineProperty(globalThis,'window',{configurable:true,value:{__wubl:{studio:st}}});
  installNativeTiming();
  const timing=window.__wublNativeTiming;
  const meter = data => {st.audio.diagnostics=data;st.onAudio({t:'meters',...data});};
  const restore=()=>{if(previous)Object.defineProperty(globalThis,'window',previous);else delete globalThis.window;};
  return {st,timing,meter,seen,restore};
}
const sample = (callbacks,over,maxMicros=1000,maxBudgetShare) => ({callbacks,overBudgetCallbacks:over,maxMicros,maxBudgetShare,buffer:128,callbackRate:48000});

test('collects every meter by phase and uses cumulative callback misses',async()=>{
  const f=fixture();
  try {
    f.timing.begin();f.meter(sample(11,0,1200));f.meter(sample(12,1,8000,3));
    f.timing.steady();f.meter(sample(13,1,1100));f.meter(sample(14,1,1300));
    f.timing.drain();f.st.audibleFrame=1792;
    const done=f.timing.waitForDrain();
    f.meter({...sample(15,1,900),frame:1920});
    await done;
    const result=f.timing.finish();
    assert.equal(result.startup.samples,2);assert.equal(result.startup.overBudgetCallbacks,1);
    assert.equal(result.startup.overBudgetWindows,1);assert.equal(result.startup.observedMaxMicros,8000);
    assert.equal(result.steady.callbacks,2);assert.equal(result.steady.maxMicros.p95,1300);
    assert.equal(nativeTimingStatus(result.startup),'dirty');assert.equal(nativeTimingStatus(result.steady),'clean');
    assert.equal(nativeTimingStatus(result.drain),'clean');assert.equal(f.seen.length,5);
  } finally {f.restore();}
});

test('incomplete telemetry can prove an overrun only with a paired callback duration and budget',()=>{
  const f=fixture({callbacks:0});
  try {
    f.timing.begin();f.meter({callbacks:1,maxMicros:8000,buffer:128,maxBudgetShare:3});
    f.timing.steady();f.meter({callbacks:2,maxMicros:8000,buffer:128});
    f.timing.drain();f.meter({callbacks:3,maxMicros:1000,buffer:128});
    const result=f.timing.finish();
    assert.equal(nativeTimingStatus(result.startup),'dirty');
    assert.equal(nativeTimingStatus(result.steady),'incomplete');
    assert.equal(result.steady.estimatedRateSamples,1);
  } finally {f.restore();}
});

test('raw interval maxima and the latest callback budget cannot imply an overrun',()=>{
  const f=fixture();
  try {
    f.timing.begin();f.meter(sample(11,0,3000,0.5625));
    f.timing.steady();f.meter(sample(12,0,3000));
    const result=f.timing.finish();
    assert.equal(result.startup.maxBudgetShare.max,0.5625);
    assert.equal(result.steady.maxBudgetShare.n,0);
    assert.equal(nativeTimingStatus(result.startup),'clean');
    assert.equal(nativeTimingStatus(result.steady),'clean');
  } finally {f.restore();}
});

test('an over-budget interval carried across a phase boundary does not count again',()=>{
  const f=fixture();
  try {
    f.timing.begin();f.meter(sample(11,1,4000,1.5));
    f.timing.steady();f.meter(sample(12,1,4000,1.5));
    const result=f.timing.finish();
    assert.equal(nativeTimingStatus(result.startup),'dirty');
    assert.equal(result.steady.maxBudgetShare.max,1.5);
    assert.equal(nativeTimingStatus(result.steady),'clean');
  } finally {f.restore();}
});

test('the first meter after the last clock can expose a late drain overrun',async()=>{
  const f=fixture();
  try {
    f.timing.drain();
    f.meter({...sample(18,0),frame:2304});
    f.st.audibleFrame=2944;
    const pending=f.timing.waitForDrain();
    f.meter({...sample(23,0),frame:2944});
    f.meter({...sample(26,1),frame:3328});
    await pending;
    const {drain}=f.timing.finish();
    assert.deepEqual(drain.boundary,{target:2944,observed:3328});
    assert.equal(drain.callbacks,16);
    assert.equal(nativeTimingStatus(drain),'dirty');
  } finally {f.restore();}
});

test('missing or stopped native clocks leave the drain incomplete',async()=>{
  for (const target of [undefined,4000]) {
    const f=fixture();
    try {
      f.timing.drain();f.meter({...sample(18,0),frame:2304});
      f.st.audibleFrame=target;
      await f.timing.waitForDrain(1);
      const {drain}=f.timing.finish();
      assert.equal(nativeTimingStatus(drain),'incomplete');
      assert.equal(nativeTimingStatus({...drain,complete:true}),'incomplete');
    } finally {f.restore();}
  }
});

test('zero samples, missing values, and reset counters are incomplete',()=>{
  const f=fixture();
  try {
    f.timing.begin();f.meter(sample(11,0));f.timing.steady();
    f.meter(sample(2,0));f.timing.drain();
    const result=f.timing.finish();
    assert.equal(result.steady.resets,1);assert.equal(nativeTimingStatus(result.steady),'incomplete');
    assert.equal(nativeTimingStatus(result.drain),'incomplete');
  } finally {f.restore();}
});

test('keeps post-fault measurements separate and rejects duplicate labels',()=>{
  const f=fixture();
  try {
    f.timing.begin();f.meter(sample(11,0));f.timing.steady();f.meter(sample(12,0));
    f.timing.mark('afterFault');f.meter(sample(13,1,4000));
    assert.throws(()=>f.timing.mark('afterFault'),/duplicate/);
    f.timing.drain();f.meter(sample(14,1));
    const result=f.timing.finish();
    assert.equal(nativeTimingStatus(result.steady),'clean');
    assert.equal(nativeTimingStatus(result.afterFault),'dirty');
    assert.equal(result.afterFault.overBudgetCallbacks,1);
  } finally {f.restore();}
});
