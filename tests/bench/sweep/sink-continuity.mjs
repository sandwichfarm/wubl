// Analyze mixer-capture peak bins outside the measured playback window.
// A bin is quiet only when both channels stay below the stated amplitude threshold.
function validCapture({frame,binFrames,frameCount,peaks,invalid}) {
  return Number.isSafeInteger(frame) && Number.isSafeInteger(binFrames) && binFrames>0 && invalid===0 &&
    Number.isSafeInteger(frameCount) && frameCount>0 && Array.isArray(peaks) &&
    peaks.length===Math.ceil(frameCount/binFrames) && peaks.every(n=>Number.isFinite(n) && n>=0);
}
function validOptions({faultFrame,rate,threshold,maxGapMs}) {
  return Number.isSafeInteger(faultFrame) && Number.isFinite(rate) && rate>0 &&
    Number.isFinite(threshold) && threshold>0 && Number.isFinite(maxGapMs) && maxGapMs>=0;
}
function quietBins(peaks,threshold) {
  let quiet=0,longest=0,run=0,start=0,longestStart=0;
  for(let i=0;i<peaks.length;i++) {
    if(peaks[i]<threshold) {
      quiet++; if(!run) start=i; run++;
      if(run>longest) { longest=run; longestStart=start; }
    } else run=0;
  }
  return {quiet,longest,longestStart};
}
export function analyzeContinuity(capture, {faultFrame, rate=48000, threshold=0.0001, maxGapMs=250}={}) {
  if (!capture || !validCapture(capture) || !validOptions({faultFrame,rate,threshold,maxGapMs})) {
    return {complete:false,reason:'invalid or incomplete mixer capture'};
  }
  const {frame,binFrames,peaks}=capture;
  const split=Math.ceil((faultFrame-frame)/binFrames);
  if (split<1 || split>=peaks.length) return {complete:false,reason:'fault is outside the mixer capture'};
  if (split*binFrames<rate*.1 || (peaks.length-split)*binFrames<rate) return {complete:false,reason:'insufficient pre-fault or held post-fault audio'};
  const before=peaks.slice(0,split),after=peaks.slice(split);
  const tail=after.slice(-Math.min(after.length,Math.ceil(rate/binFrames)));
  const {quiet,longest,longestStart}=quietBins(after,threshold);
  const ms=frames=>frames*1000/rate;
  const peak=values=>Math.max(...values);
  const quietMs=ms(quiet*binFrames), longestQuietMs=ms(longest*binFrames);
  const beforePeak=peak(before), afterPeak=peak(after), tailPeak=peak(tail);
  return {complete:true,threshold,binFrames,frame,faultFrame,split,quantizationMs:ms(binFrames),
    beforePeak,afterPeak,tailPeak,quietMs,longestQuietMs,
    longestQuietStartMs:longest ? ms(longestStart*binFrames) : null,
    heldRecovered:beforePeak>threshold && afterPeak>threshold && tailPeak>threshold,
    continuous:beforePeak>threshold && tailPeak>threshold && longest===0,
    withinLimit:beforePeak>threshold && tailPeak>threshold && longestQuietMs<=maxGapMs,
    maxGapMs};
}
