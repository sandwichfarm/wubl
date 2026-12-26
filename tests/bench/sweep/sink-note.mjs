import { createHash } from 'node:crypto';
import { droppedOutput, openCounters, validClockProof } from './clock-proof.mjs';

// Playwright serializes this whole function. The tap starts at signal.frame,
// while each live event goes to the scheduler's frontier at that instant.
// Neither the wall-clock wait nor the horizon at the end identifies that block.
export function installNoteProbe(target=window) {
  const block=512;
  function peak(pcm,from,to) {
    let value=0;
    for (let i=from*2;i<to*2;i++) value=Math.max(value,Math.abs(pcm[i]));
    return value;
  }
  function level({pcm}) {
    const frames=pcm.length/2;
    return {frames,peak:peak(pcm,0,frames),tailPeak:peak(pcm,frames-block,frames)};
  }
  function issue(note) {
    if (!Number.isFinite(note.peak)) return 'nonfinite-pcm';
    if (note.prePeak>=.001 || note.leadPeak>.0001) return 'overlapping-note';
    if (note.onset===null || note.onset>=note.pressFrame+block) return 'missing-attack';
    if (note.heldPeak<=.01 || note.heldEndPeak<=.01) return 'missing-held-note';
    if (note.tailPeak>=.001) return 'audible-tail';
    return null;
  }
  function measure(signal,pressFrame,releaseFrame,expectedFrames) {
    const {pcm,frame:startFrame}=signal;
    const frames=pcm.length/2, press=pressFrame-startFrame, release=releaseFrame-startFrame;
    const note={startFrame,frames,pressFrame,releaseFrame,valid:false,issue:'incomplete-capture',
      onset:null,prePeak:null,heldPeak:null,tailPeak:null,tailFrames:0};
    if (frames!==expectedFrames || signal.missingFrames!==0 ||
        ![startFrame,pressFrame,releaseFrame].every(n=>Number.isSafeInteger(n) && n>=0)) return note;
    // Require an observed pre-roll, a separate held block and time for Poly's
    // 10 ms release. Test just the final block to allow Saturate's filter tail.
    if (press<block || release-press<2*block || frames-release<2*block) return note;
    note.prePeak=peak(pcm,0,press);
    note.leadPeak=peak(pcm,press-block,press);
    note.heldPeak=peak(pcm,press,release);
    note.heldEndPeak=peak(pcm,release-block,release);
    note.tailFrames=block;
    note.tailPeak=peak(pcm,frames-block,frames);
    note.peak=Math.max(note.prePeak,note.heldPeak,peak(pcm,release,frames));
    for (let i=press*2;i<release*2;i++) {
      if (Math.abs(pcm[i])>.0001) { note.onset=startFrame+Math.floor(i/2); break; }
    }
    note.issue=issue(note);
    note.valid=note.issue===null;
    return note;
  }
  target.__sinkNote={measure,level};
}

const frame = value => Number.isSafeInteger(value) && value >= 0;
const finite = value => Number.isFinite(value) && value >= 0;
const inHorizon = value => Number.isSafeInteger(value) && value >= 20 && value <= 150;
const phases = ['startup','steady','drain'];
const windowMs = 14400 / 48;

/** Recheck the raw receipt after transport. A saved valid flag alone cannot
 * establish that the hold, release and both edges were actually observed. */
function validWindow(note) {
  if (note?.valid !== true || note.issue !== null || note.frames !== 14400 || note.tailFrames !== 512) return false;
  const {startFrame,pressFrame,releaseFrame,onset,peak,prePeak,leadPeak,heldPeak,heldEndPeak,tailPeak} = note;
  if (![startFrame,pressFrame,releaseFrame,onset].every(frame) ||
      ![peak,prePeak,leadPeak,heldPeak,heldEndPeak,tailPeak].every(finite)) return false;
  return pressFrame-startFrame >= 512 && releaseFrame-pressFrame >= 1024 &&
    startFrame+note.frames-releaseFrame >= 1024 && onset >= pressFrame && onset < pressFrame+512 &&
    prePeak < .001 && leadPeak <= .0001 && heldPeak > .01 && heldEndPeak > .01 &&
    tailPeak < .001 && heldEndPeak <= heldPeak && peak >= heldPeak;
}

function validMaster(master, note) {
  if (!validWindow(master?.note) || !frame(master.generation) || master.generation === 0) return false;
  const {onset} = master.note;
  return ['startFrame','pressFrame','releaseFrame','onset'].every(key => master.note[key] === note[key]) &&
    master.covered === note.frames && master.faults === 0 &&
    frame(master.quantumFrame) && master.quantumFrame === Math.floor(onset/128)*128 &&
    finite(master.gain) && Math.fround(master.gain) === Math.fround(10**(-36/20));
}

// Require the output clock to advance across the same press and release.
// Samples older than the entire note window cannot certify this event.
function freshTimestamp(stamp, at, skew) {
  const contextAge = (stamp?.contextNow-stamp?.contextTime)*1000;
  return stamp?.running === true && stamp.sampleRate === 48000 &&
    finite(stamp.contextNow) && contextAge >= -skew && contextAge <= windowMs &&
    finite(stamp.contextTime) && stamp.contextTime > 0 && finite(stamp.performanceTime) &&
    stamp.performanceTime > 0 && at-stamp.performanceTime <= windowMs && stamp.performanceTime <= at+skew;
}

function browserOutput(r, skew) {
  const {timestamp:a,releaseTimestamp:b,at,releaseAt} = r;
  if (!freshTimestamp(a,at,skew) || !freshTimestamp(b,releaseAt,skew) ||
      b.performanceTime <= a.performanceTime || b.contextTime <= a.contextTime || b.contextNow <= a.contextNow) return null;
  return (r.master.note.onset-a.contextTime*48000)/48+a.performanceTime-at;
}

function nativeOutput(r) {
  const {master:m,clockAgeMs,at,releaseClock} = r;
  if (!frame(m.delay) || !frame(r.nativeDelay) || !finite(m.readMs) ||
      !finite(clockAgeMs) || clockAgeMs > windowMs || !finite(releaseClock) ||
      releaseClock <= at-clockAgeMs || releaseClock > r.releaseAt || r.releaseAt-releaseClock > windowMs) return null;
  return m.readMs + (m.note.onset-m.quantumFrame+m.delay)/48 - at;
}

export function outputEstimate(r, native, skew) {
  if (!finite(skew) || !validMaster(r.master,r.note)) return null;
  const value = native ? nativeOutput(r) : browserOutput(r,skew);
  return finite(value) && value > skew ? value : null;
}

export function sampleDigest(values, negativeZero=[]) {
  // JSON loses the sign of zero. Restore the exact bits captured in the page
  // before making the same little-endian Float32 digest on replay.
  const pcm = Buffer.alloc(values.length*4);
  values.forEach((value,i) => pcm.writeFloatLE(value, i*4));
  for (const index of negativeZero) pcm.writeFloatLE(-0,index*4);
  return createHash('sha256').update(pcm).digest('hex');
}

function validPlan(proof, native, lock) {
  if (!validClockProof(proof,native,lock) || !openCounters(proof,...phases) || droppedOutput(proof,...phases)) return false;
  return phases.every(phase => {
    const {minHorizon:min,maxHorizon:max,minLead,maxLead} = proof.phases[phase];
    if (!inHorizon(min) || !inHorizon(max) || max < min || !frame(minLead) || !frame(maxLead)) return false;
    if (lock !== null && (min !== lock || max !== lock || maxLead > (native ? 2560 : 2432))) return false;
    return minLead >= min*48+512 && maxLead <= max*48+512+(native ? 511 : 0);
  });
}

function validOnset(result, row) {
  const {horizon,releaseHorizon,lock,leadFrames,note,onset,engineMs,at,releaseAt} = result;
  const steady = row.clockProof.phases.steady;
  const observed = h => inHorizon(h) && h >= steady.minHorizon && h <= steady.maxHorizon;
  if (lock !== row.clockProof.lock || !observed(horizon) || !observed(releaseHorizon) ||
      leadFrames !== horizon*48+512) return false;
  if (!finite(at) || !finite(releaseAt) || at >= releaseAt || !finite(result.frame) ||
      !finite(engineMs) || !validWindow(note) || !validMaster(result.master,note) ||
      onset !== note.onset || engineMs !== (onset-result.frame)/48) return false;
  const estimate = outputEstimate(result,row.target === 'desktop',row.inputSkewBoundMs);
  return result.outputMs === estimate && result.outputStatus === (estimate === null ? 'unavailable' : 'observed');
}

function validParity(row) {
  const {sample,offline,sampleNegativeZero:signs} = row;
  // The 24 archived #196 observations cover both hosts and both policies.
  // Every one also matches the 18 A/C/D0 pre-correction observations.
  const expected = '213eaefd1e3a63421db1ca0c8ec914e23b52d5048a6aebfd06cbad272a12ec20';
  const accepted = render => render?.bytes === 1920044 && Number.isFinite(render.ms) && render.ms > 0 &&
    render.sha === 'bb3500d03bd40a538bd36ab7ac54916218321339eb3caee718797928fc05593c';
  return Array.isArray(sample) && sample.length === 2048 &&
    sample.every(value => Number.isFinite(value) && Math.fround(value) === value) &&
    Array.isArray(signs) && signs.every((i,j) => frame(i) && sample[i] === 0 && (!j || i > signs[j-1])) &&
    row.sampleSha256 === expected && sampleDigest(sample,signs) === expected &&
    Array.isArray(offline) && offline.length === 2 && offline.every(accepted);
}

export function validInputResults(row) {
  if (!['web','desktop'].includes(row?.target) || !['lock','adaptive'].includes(row.horizon)) return false;
  const native = row.target === 'desktop', lock = row.horizon === 'lock' ? 40 : null;
  if (!validPlan(row.clockProof,native,lock) || !validParity(row)) return false;
  if (row.observation && row.inputSkewBoundMs !== row.observation.skewBoundMs) return false;
  const {results,outputStatus} = row;
  if (!Array.isArray(results) || results.length !== 12 || row.failed ||
      results.some(r => !r || !validOnset(r,row))) return false;
  if (results.some((r,i) => i > 0 && (r.at <= results[i-1].releaseAt ||
    r.note.startFrame < results[i-1].note.startFrame + 14400))) return false;
  const observed = results.filter(r => r.outputStatus === 'observed').length;
  return outputStatus?.observed === observed && outputStatus.unavailable === 12-observed &&
    outputStatus.source === (native ? 'native-callback' : 'web-output-timestamp');
}
