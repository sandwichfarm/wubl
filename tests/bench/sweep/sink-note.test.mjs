import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installNoteProbe } from './sink-note.mjs';

const page={};
installNoteProbe(page);
const {measure,level}=page.__sinkNote;

function fixture({frames=14400,press=3072,release=7168,delay=21}={}) {
  const frame=512*5000, pcm=new Float32Array(frames*2);
  // Right channel only. A left-channel-only lookup would miss this attack.
  for (let n=press+delay;n<release+480;n++) pcm[2*n+1]=-.125;
  const signal={frame,pcm,missingFrames:0};
  return {signal,pcm,press,release,read:()=>measure(signal,frame+press,frame+release,frames)};
}

test('finds an absolute onset at the actual press block despite a rising horizon',()=>{
  const {signal,read,press,release}=fixture({press:8192,release:12800});
  const note=read();
  assert.equal(note.valid,true);
  assert.equal(note.onset,signal.frame+press+21);
  assert.equal(note.releaseFrame,signal.frame+release);
  assert.equal(note.prePeak,0);
  assert.equal(note.heldEndPeak,.125);
  assert.equal(note.tailFrames,512);
  assert.equal(note.tailPeak,0);
});

test('the first and last sample of the press block count, a later block does not',()=>{
  for (const delay of [0,511]) assert.equal(fixture({delay}).read().valid,true);
  assert.equal(fixture({delay:512}).read().issue,'missing-attack');
});

test('a preceding note cannot substitute for or overlap the measured press',()=>{
  const {pcm,read,press}=fixture();
  pcm[2*press-1]=.004;
  assert.equal(read().issue,'overlapping-note');
  pcm.fill(0,press*2);
  assert.equal(read().onset,null);
  assert.equal(read().valid,false);
});

test('a fading effect tail below the quiet limit does not reset the onset clock',()=>{
  const {signal,pcm,read,press}=fixture();
  pcm[0]=.0002;
  assert.equal(read().onset,signal.frame+press+21);
  assert.equal(read().valid,true);
  pcm[2*press-2]=.0002;
  assert.equal(read().issue,'overlapping-note');
});

test('an isolated click or early release cannot pass as a sustained note',()=>{
  const {pcm,read,press}=fixture();
  pcm.fill(0,(press+80)*2);
  assert.equal(read().issue,'missing-held-note');
});

test('the retrigger must include its own attack and finish releasing',()=>{
  const {pcm,read,release}=fixture({frames:21600,press:4608,release:10240});
  assert.equal(read().valid,true);
  pcm.fill(.12,release*2);
  assert.equal(read().issue,'audible-tail');
  pcm.fill(0,0,release*2);
  assert.equal(read().issue,'missing-attack');
});

test('uncovered edges, missing PCM and nonfinite samples invalidate a probe',()=>{
  const {signal,read,pcm}=fixture();
  for (const args of [{press:0},{release:3072},{release:14336}]) {
    assert.equal(fixture(args).read().issue,'incomplete-capture');
  }
  signal.missingFrames=1;
  assert.equal(read().issue,'incomplete-capture');
  signal.missingFrames=0;
  pcm[2]=NaN;
  assert.equal(read().issue,'nonfinite-pcm');
  signal.pcm=pcm.subarray(2);
  assert.equal(read().issue,'incomplete-capture');
});

test('a restored held key must still sound at the end of the observation',()=>{
  const {signal,pcm}=fixture();
  assert.deepEqual(level(signal),{frames:14400,peak:.125,tailPeak:0});
  pcm[pcm.length-2]=.125;
  assert.equal(level(signal).tailPeak,.125);
});
