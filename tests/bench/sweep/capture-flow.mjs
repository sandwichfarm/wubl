// Optional, in-page measurement of the live sidechain. The capture worklet and
// simulated native input both deliver 512-frame stereo chunks. Observe the
// unmodified FIFO, including a cached second read of the same block.
export function installCaptureFlow() {
  const st = window.__wubl.studio, fifo = st.liveFifo, block = 512;
  if (!fifo || window.__captureFlow || fifo.frames % block) throw Error('Expected an active block-aligned input');
  const push = fifo.push, take = fifo.take, pending = Array(fifo.frames / block).fill(null);
  const started = performance.now(), age = [], lead = [], startingFrames = fifo.frames;
  let discontinuities = 0, burst = 0, maxBurst = 0;
  let discardedFrames = fifo.discardedFrames ?? 0;
  let reads = 0, arrivals = 0, different = 0, empty = 0, duplicates = 0, invalid = 0, last;
  const frame = st.audio.native ? () => st.audibleFrame : () => Math.round(st.ctx.currentTime * 48000);
  function put(data) {
    const item = { data, time: performance.now(), frame:frame() };
    push.call(this,data);
    arrivals++;
    burst = 0;
    if (data.length !== 2*block || this.frames % block) invalid++;
    pending.push(item);
    // If the FIFO dropped old input its own overflow counter also fails the trial.
    while (pending.length * block > this.frames) pending.shift();
  }
  function get(t0,frames,destination) {
    const pcm = take.call(this,t0,frames,destination);
    if (t0 === last) { duplicates++; return pcm; }
    if (!Number.isSafeInteger(t0) || (last !== undefined && t0 !== last+block)) discontinuities++;
    last = t0;
    maxBurst = Math.max(maxBurst,++burst);
    // A restart advances the read head separately from hard overflow in push.
    // Charge only the reported discard. A mismatched sample must still fail.
    if (this.resyncs) {
      const dropped = this.discardedFrames;
      const count = (dropped - discardedFrames) / block;
      if (!Number.isSafeInteger(count) || count < 0 || count > pending.length) invalid++;
      else if (count) pending.splice(0, count);
      discardedFrames = dropped;
    }
    if (!pcm) { empty++; return pcm; }
    reads++;
    const input = pending.shift();
    if (input === undefined || this.frames !== pending.length * block || frames !== block || pcm.length !== 2*block) invalid++;
    if (input) {
      if (age.length < 65536) {
        age.push(performance.now()-input.time);
        lead.push((t0-input.frame)/48);
      } else invalid++;
      for (let i=0;i<pcm.length;i++) if (pcm[i] !== input.data[i]) { different++; break; }
    }
    return pcm;
  }
  function stats(series) {
    series.sort((a,b)=>a-b);
    const q=n=>series[Math.ceil(series.length*n)-1] ?? null;
    return {n:series.length,min:series[0] ?? null,p50:q(.5),p95:q(.95),p99:q(.99),max:series.at(-1) ?? null};
  }
  fifo.push=put; fifo.take=get;
  window.__captureFlow = {
    finish() {
      if (fifo !== st.liveFifo || fifo.push !== put || fifo.take !== get) invalid++;
      fifo.push=push; fifo.take=take;
      delete window.__captureFlow;
      return {elapsedMs:performance.now()-started,arrivals,reads,empty,duplicates,invalid,different,
        startingFrames,endingFrames:fifo.frames,discontinuities,discardedFrames,resyncs:fifo.resyncs??0,maxBurst,
        clock:st.audio.native?'last-native-clock':'context-frame',block,target:fifo.target,
        fifoMs:stats(age),toScheduledFrameMs:stats(lead)};
    },
  };
}

function conserved(r) {
  const valid=n=>Number.isSafeInteger(n) && n>=0;
  return [r.startingFrames,r.endingFrames,r.reads,r.arrivals].every(valid) &&
    r.startingFrames%r.block===0 && r.endingFrames%r.block===0 &&
    r.startingFrames+r.arrivals*r.block===r.endingFrames+r.reads*r.block;
}

// Include corrections before installation and when latency observation is
// disabled. Historical FIFO counters did not report capture realignment.
function continuousInput(r) {
  return (r.resyncs===undefined || r.resyncs===0) && (r.discardedFrames===undefined || r.discardedFrames===0);
}

export function healthyCapture(sample) {
  return sample?.underflows===0 && sample.overflows===0 && continuousInput(sample);
}

export function validCaptureFlow(r) {
  return r?.elapsedMs>0 && r.block===512 && r.invalid===0 && r.different===0 && r.empty===0 &&
    r.discontinuities===0 && continuousInput(r) && conserved(r) &&
    // Reads of the pre-existing queue have no arrival timestamp. Every
    // other read must supply both PCM parity and a latency observation.
    r.fifoMs?.n>0 && r.fifoMs.n===r.toScheduledFrameMs?.n &&
    r.reads===r.fifoMs.n+r.startingFrames/r.block && r.fifoMs.n>=.95*r.elapsedMs*48/r.block &&
    Number.isFinite(r.fifoMs.p50) && Number.isFinite(r.toScheduledFrameMs.p50);
}

// Exercise sudden extra reads without relying on coincident host contention.
// Playwright serializes this whole function into the test page.
export function installInputSteps() {
  const st=window.__wubl.studio, policy=st.governor?.horizonPolicy;
  if (!st.liveFifo || !policy || window.__inputSteps) throw Error('Expected live input and an idle governor probe');
  const update=policy.update, own=Object.hasOwn(policy,'update'), changes=[], start=performance.now();
  const snapshot=()=>({ms:performance.now()-start,horizon:st.horizonMs,
    queued:st.liveFifo.frames,underflows:st.liveFifo.underflows,overflows:st.liveFifo.overflows,xruns:st.xruns});
  const initial=snapshot();
  policy.update=function(observation,blockMs) {
    if (observation.locked) throw Error('Expected unlocked playback');
    const proposed=update.call(this,observation,blockMs);
    if (changes.length===3 || performance.now()-start<2000+changes.length*2500) return proposed;
    const to=observation.horizon+10;
    changes.push({...snapshot(),proposed,to});
    return to;
  };
  window.__inputSteps=()=>{
    if (own) policy.update=update;
    else delete policy.update;
    delete window.__inputSteps;
    return {initial,changes,final:snapshot()};
  };
}

export function validInputSteps(steps) {
  return steps?.changes?.length===3 && steps.changes.every(({ms,horizon,to},i)=>
    Number.isFinite(ms) && ms>=2000+2500*i && ms<=steps.final?.ms &&
    Number.isFinite(horizon) && to===horizon+10 && to<=150);
}
