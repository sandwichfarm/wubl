import assert from 'node:assert/strict';
import { test } from 'node:test';
import { syntheticInput } from '../acid-flow/test-inputs.mjs';
import { outputEstimate, sampleDigest, validInputResults } from './sink-note.mjs';
import { createInputTap } from './sink-output.mjs';

function listen({horizon='lock',target='web',mutate,skew=1}={}) {
  const row = syntheticInput(horizon,target);
  row.observation = {skewBoundMs:skew};
  const tap = createInputTap();
  tap.begin(row.results);
  // Reuse and poison the exact same borrowed array on every callback.
  const pcm = new Float32Array(256), gain = Math.fround(10**(-36/20));
  for (const r of row.results) {
    const {startFrame, releaseFrame} = r.note;
    for (let t=startFrame; t<startFrame+14400; t+=128) {
      pcm.fill(0);
      for (let i=0; i<128; i++) if (t+i >= r.onset && t+i < releaseFrame+480) pcm[i*2+1] = -.25*gain;
      const q = {generation:1, consumedFrame:t, frames:128, coverage:[128], clips:0,
        master:pcm, masterGain:gain, readMs:r.at+(t-r.frame)/48, delay:target === 'desktop' ? 0 : null};
      if (mutate && r === row.results[0]) mutate(q,r,tap);
      tap.onQuantum(q);
      pcm.fill(NaN);
    }
  }
  tap.finish(row);
  return row;
}

test('retains the independent post-master right-channel onset for both hosts and both policies', () => {
  for (const target of ['web','desktop']) for (const horizon of ['lock','adaptive']) {
    const row = listen({target,horizon});
    assert.ok(validInputResults(JSON.parse(JSON.stringify(row))));
    assert.equal(row.outputStatus.observed,12);
    for (const r of row.results) {
      assert.equal(r.master.note.onset,r.onset);
      assert.equal(r.master.note.peak,.25);
      assert.equal(r.master.note.frames,14400);
      assert.equal(r.outputMs,r.trackOutputMs);
      assert.equal(r.master.note.valid,true);
    }
  }
});

test('native onset uses callback delay and consumer clock even when the track estimate differs', () => {
  const row = listen({target:'desktop',mutate(q){ q.delay = 48; q.readMs += 5; }});
  const first = row.results[0];
  assert.ok(Math.abs(first.outputMs-first.trackOutputMs-6) < 1e-8);
  assert.ok(validInputResults(row));
  first.outputMs = first.trackOutputMs;
  assert.equal(validInputResults(row),false);
});

test('no favorable clock can rescue a missing, duplicated, stale, muted or corrupted quantum', () => {
  const perturbations = [
    q => { q.generation++; }, q => { q.coverage[0] = 127; }, q => { q.clips++; },
    q => { q.master = null; }, q => { q.masterGain = .5; }, q => { q.master[0] = NaN; },
    q => { q.master.fill(0); }, (q,r,tap) => tap.onQuantum(q),
  ];
  for (const perturb of perturbations) {
    const row = listen({mutate(q,r,tap){
      if (q.consumedFrame === r.note.pressFrame) perturb(q,r,tap);
    }});
    assert.equal(validInputResults(row),false,String(perturb));
    assert.equal(row.results[0].outputMs,null);
  }
  const missed = listen({mutate(q){ q.consumedFrame += 19200*20; }});
  assert.equal(missed.results[0].master.covered,0);
  assert.equal(validInputResults(missed),false);
});

test('native clocks with absent delay, discontinuity or uncertain origin give explicit unavailability', () => {
  for (const change of [
    q => { delete q.delay; }, q => { q.delay = -1; }, q => { q.readMs = NaN; },
    (q,r) => { r.nativeDelay = null; }, (q,r) => { r.clockAgeMs = 301; },
    (q,r) => { r.releaseClock = r.at-r.clockAgeMs; }, q => { q.readMs -= 80; },
  ]) {
    const row = listen({target:'desktop',mutate:change});
    assert.ok(validInputResults(row));
    assert.equal(row.outputStatus.unavailable,1);
    assert.equal(row.results[0].outputMs,null);
    assert.ok(Number.isFinite(row.results[0].engineMs));
  }
  for (const skew of [null,100]) {
    const row = listen({target:'desktop',skew});
    assert.equal(row.outputStatus.unavailable,12);
    assert.ok(validInputResults(row));
  }
});

test('a stale, paused or absent Web clock never inherits a finite pre-master latency', () => {
  for (const perturb of [
    r => { r.timestamp = null; }, r => { r.timestamp.performanceTime = 0; },
    r => { r.timestamp.performanceTime = r.at-301; },
    r => { r.timestamp.performanceTime = r.at+20; },
    r => { r.timestamp.sampleRate = 44100; }, r => { r.timestamp.running = false; },
    r => { r.timestamp.contextTime = 1; }, r => { r.timestamp.contextTime = r.timestamp.contextNow+.25; },
    r => { r.releaseTimestamp.contextNow = r.timestamp.contextNow; },
    r => { r.timestamp.contextTime = 0; }, r => { r.releaseTimestamp = r.timestamp; },
    r => { r.releaseTimestamp.contextTime = r.timestamp.contextTime; },
  ]) {
    const row = listen({mutate(q,r){ perturb(r); }});
    assert.ok(validInputResults(row));
    assert.equal(row.outputStatus.unavailable,1);
    const first = row.results[0];
    assert.equal(first.outputStatus,'unavailable');
    assert.equal(first.outputMs,null);
    assert.equal(outputEstimate(first,false,row.inputSkewBoundMs),null);
    first.outputMs = first.engineMs;
    assert.equal(validInputResults(row),false);
  }
});

test('the per-note decisions are reproducible from archived clocks and amplitudes', () => {
  for (const change of [
    r => { r.engineMs += .1; }, r => { r.at = r.releaseAt; }, r => { r.onset++; },
    r => { r.master.note.pressFrame++; }, r => { r.master.note.frames--; },
    r => { r.note.tailFrames = 0; }, r => { r.note.tailPeak = .5; },
    r => { r.note.prePeak = .1; }, r => { r.note.heldEndPeak = 0; },
    r => { r.note.leadPeak = null; }, r => { r.note.onset = null; },
    r => { r.note.pressFrame += 512; }, r => { r.note.releaseFrame = r.note.pressFrame+512; },
    r => { r.master.quantumFrame += 128; }, r => { r.master.generation = 0; },
    r => { r.master.covered--; }, r => { r.master.faults++; }, r => { r.master.gain = 1; },
    r => { r.outputStatus = 'unavailable'; }, r => { r.master = undefined; },
  ]) {
    const row = syntheticInput();
    change(row.results[0]);
    assert.equal(validInputResults(row),false,String(change));
  }
});

test('both policy receipts, clock envelopes, sample evidence and complete WAV identities are mandatory', () => {
  assert.notEqual(sampleDigest([-0,.25]),sampleDigest([0,.25]));
  assert.equal(sampleDigest([-0,.25]),sampleDigest([0,.25],[0]));
  const signed = syntheticInput();
  signed.sample[1] = -0;
  signed.sampleNegativeZero = [1];
  signed.sampleSha256 = sampleDigest(signed.sample);
  const replayed = JSON.parse(JSON.stringify(signed));
  assert.equal(sampleDigest(replayed.sample,replayed.sampleNegativeZero),signed.sampleSha256);
  assert.equal(validInputResults(replayed),false); // Self-consistent, but different from the frozen sample.
  replayed.sampleNegativeZero = [];
  assert.notEqual(sampleDigest(replayed.sample,replayed.sampleNegativeZero),signed.sampleSha256);
  assert.equal(validInputResults(null),false);
  for (const change of [
    row => { row.target = 'browser'; }, row => { row.horizon = 'unknown'; },
    row => { row.failed = true; }, row => { row.outputStatus.source = 'other'; },
    row => { row.outputStatus.observed--; }, row => { row.results.splice(0,1); },
    row => { row.results[0] = row.results[1]; }, row => { row.results[0] = null; },
    row => { row.results[0].leadFrames++; }, row => { row.results[0].lock = 25; },
    row => { row.results[0].releaseHorizon++; }, row => { row.results[0].horizon--; },
    row => { row.clockProof.complete = false; }, row => { row.clockProof.phases.startup.minHorizon = null; },
    row => { row.clockProof.phases.drain.maxHorizon = 151; }, row => { row.clockProof.phases.steady.minHorizon = 19; },
    row => { row.clockProof.phases.steady.counters.maskedClocks = 1; },
    row => { row.observation = {skewBoundMs:10}; }, row => { row.sample.pop(); },
    row => { row.sampleNegativeZero = [2]; }, row => { row.sampleNegativeZero = [-1]; },
    row => { row.sample[3] = .125; }, row => { row.sample = []; }, row => { row.offline[1].bytes--; },
    row => { row.offline[0].sha = row.offline[1].sha = 'a'.repeat(64); }, row => { row.offline.pop(); },
  ]) {
    for (const mode of ['lock','adaptive']) {
      const row = syntheticInput(mode);
      change(row);
      assert.equal(validInputResults(row),false,String(change));
    }
  }
  const locked = syntheticInput('lock','desktop');
  locked.clockProof.phases.startup.maxLead++;
  assert.equal(validInputResults(locked),false);
  const adaptive = syntheticInput('adaptive','desktop');
  adaptive.clockProof.phases.steady.minLead = 640;
  assert.equal(validInputResults(adaptive),false);
});
