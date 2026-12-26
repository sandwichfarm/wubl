// The independent sink is read after the measured interval. Its callbacks
// borrow a 128-frame stereo buffer. Preserve only each 300 ms note window,
// then release the transient PCM before sealing the per-note observations.
import { installNoteProbe, outputEstimate, sampleDigest } from './sink-note.mjs';

const frames = 14400;
const gain = Math.fround(10**(-36/20));
const probe = {};
installNoteProbe(probe);

function makeWindow({note}) {
  const pcm = new Float32Array(frames*2);
  return { frame:note.startFrame, pcm, covered:0, faults:0, generation:null, attack:null };
}

function consume(window, note, q) {
  const {consumedFrame:start,master,masterGain} = q;
  const from = Math.max(start,window.frame), to = Math.min(start+q.frames,window.frame+frames);
  if (from >= to) return;
  window.generation ??= q.generation;
  if (from !== window.frame+window.covered || window.generation !== q.generation ||
      q.frames !== 128 || master?.length !== q.frames*2 || q.coverage?.[0] !== q.frames ||
      q.clips !== 0 || Math.fround(masterGain) !== gain) {
    window.faults++;
    return;
  }
  window.covered += to-from;
  // This fixture has a constant -36 dB master and no master effects.
  // Refer the consumer sample to the same amplitude scale as the track tap
  // so both independent attacks apply exactly the original .0001 threshold.
  for (let frame=from; frame<to; frame++) {
    const source = (frame-start)*2, dest = (frame-window.frame)*2;
    window.pcm[dest] = master[source]/masterGain;
    window.pcm[dest+1] = master[source+1]/masterGain;
    if (window.attack || frame < note.pressFrame || frame >= note.releaseFrame) continue;
    if (Math.max(Math.abs(window.pcm[dest]), Math.abs(window.pcm[dest+1])) > .0001) {
      window.attack = {quantumFrame:start, readMs:q.readMs, delay:q.delay ?? null, gain:masterGain};
    }
  }
}

function receipt(window, note) {
  const {covered,faults,generation,attack,frame,pcm} = window;
  const signal = {frame,pcm,missingFrames:frames-covered};
  return { covered, faults, generation, ...attack,
    note:probe.__sinkNote.measure(signal,note.pressFrame,note.releaseFrame,frames) };
}

export function createInputTap() {
  let records = [];
  return {
    begin(results) {
      records = results.map(result => ({result,window:makeWindow(result)}));
    },
    onQuantum(q) {
      for (const {result,window} of records) consume(window,result.note,q);
    },
    finish(row) {
      const native = row.target === 'desktop';
      row.inputSkewBoundMs = row.observation?.skewBoundMs ?? null;
      let observed = 0;
      for (const {result:r,window} of records) {
        r.master = receipt(window,r.note);
        r.trackOutputMs = r.outputMs;
        r.outputMs = outputEstimate(r,native,row.inputSkewBoundMs);
        r.outputStatus = r.outputMs === null ? 'unavailable' : 'observed';
        if (r.outputMs !== null) observed++;
      }
      row.outputStatus = {observed,unavailable:records.length-observed,
        source:native ? 'native-callback' : 'web-output-timestamp'};
      if (row.sample) row.sampleSha256 = sampleDigest(row.sample,row.sampleNegativeZero);
      records = [];
    },
  };
}
