import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeContinuity } from './sink-continuity.mjs';

const options={faultFrame:5120,rate:48000,threshold:.001,maxGapMs:25};
const capture=peaks=>({frame:0,binFrames:256,frameCount:peaks.length*256,peaks,invalid:0});

test('measures bounded dropout and accepts a sustained held note',()=>{
  const peaks=Array(240).fill(.1); peaks.fill(0,24,27);
  const result=analyzeContinuity(capture(peaks),options);
  assert.equal(result.complete,true);
  assert.equal(result.heldRecovered,true);
  assert.equal(result.continuous,false);
  assert.equal(result.withinLimit,true);
  assert.equal(result.longestQuietMs,16);
  assert.equal(result.quietMs,16);
});

test('a quiet tail or excessive dropout is never continuous recovery',()=>{
  const silence=Array(240).fill(.1); silence.fill(0,20);
  const result=analyzeContinuity(capture(silence),options);
  assert.equal(result.heldRecovered,false);
  assert.equal(result.continuous,false);
  const gap=Array(240).fill(.1); gap.fill(0,21,27);
  assert.equal(analyzeContinuity(capture(gap),options).withinLimit,false);
});

test('refuses missing, nonfinite, empty or incorrectly anchored capture',()=>{
  for(const sample of [null,capture([]),capture([NaN]),{...capture([1]),invalid:1},capture([1,1])]) {
    assert.equal(analyzeContinuity(sample,options).complete,false);
  }
});
