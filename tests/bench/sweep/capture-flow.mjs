// Optional, in-page measurement of the live sidechain. The capture worklet and
// simulated native input both deliver 512-frame stereo chunks. Observe the
// unmodified FIFO, including a cached second read of the same block.
export function installCaptureFlow() {
  const st = window.__wubl.studio, fifo = st.liveFifo, block = 512;
  if (!fifo || window.__captureFlow || fifo.frames % block) throw Error('Expected an active block-aligned input');
  const push = fifo.push, take = fifo.take, pending = Array(fifo.frames / block).fill(null);
  const started = performance.now(), age = [], lead = [], startingFrames = fifo.frames;
  let discontinuities = 0, burst = 0, maxBurst = 0;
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
        startingFrames,endingFrames:fifo.frames,discontinuities,maxBurst,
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

export function validCaptureFlow(r) {
  return r?.elapsedMs>0 && r.block===512 && r.invalid===0 && r.different===0 && r.empty===0 &&
    r.discontinuities===0 && conserved(r) &&
    // Reads of the pre-existing queue have no arrival timestamp. Every
    // other read must supply both PCM parity and a latency observation.
    r.fifoMs?.n>0 && r.fifoMs.n===r.toScheduledFrameMs?.n &&
    r.reads===r.fifoMs.n+r.startingFrames/r.block && r.fifoMs.n>=.95*r.elapsedMs*48/r.block &&
    Number.isFinite(r.fifoMs.p50) && Number.isFinite(r.toScheduledFrameMs.p50);
}
