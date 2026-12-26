import { bit } from './capacity-windows.mjs';

// Each non-constant mask is serialized as one quantum index, lane, and
// four unsigned words. A set signal bit without an exception means 128 frames.
function ones(word) {
  let n = 0;
  for (; word; word &= word - 1) n++;
  return n;
}

function population(values, at, n) {
  let count = 0;
  for (let j=0; j<n; j++) count += ones(values[at+j]);
  return count;
}

function changes(c, { start, end }, positions, activity) {
  let valid = c.activity.length % 6 === 0;
  for (let i=0; i<c.activity.length; i+=6) {
    const q = c.activity[i], lane = c.activity[i+1];
    if (q < start || q >= end) continue;
    const count = population(c.activity,i+2,4);
    if (!bit(c.signal,q,lane) || count === 0 || count === 128) valid = false;
    const position = positions.get(lane);
    if (position !== undefined && bit(c.direct,q,lane)) activity[position] -= 128-count;
  }
  return valid && activity.every(v => v >= 0);
}

function clipEvidence(c, start, end) {
  const size = c.clipped.length;
  if (size % 9 !== 0) return false;
  let observed = 0, expected = 0;
  for (let i=0; i<size; i+=9) {
    const q = c.clipped[i];
    if (q < start || q >= end) continue;
    const count = population(c.clipped, i+1, 8);
    if (count !== c.clips[q]) return false;
    observed += count;
  }
  for (let i=start; i<end; i++) expected += c.clips[i];
  return observed === expected;
}

function gainsValid(sink, fixed, end) {
  if (!sink.gains.length || sink.gains[0].consumedFrame > sink.first) return false;
  const gain = Math.fround(10 ** (-12 / 20));
  return sink.gains.filter(g => g.consumedFrame < end).every(({values}) =>
    values.length === 146 && values.every(Number.isFinite) &&
    (!fixed || sink.lanes.every(i => values[2*i] === gain && values[2*i+1] === gain)));
}

function masterStats(c, start, end, fixed) {
  let first = -1, last = -1, clips = 0, silent = 0, peak = 0, valid = true;
  for (let q=start; q<end; q++) {
    if (!c.generation[q] || !Number.isFinite(c.masterGain[q])) valid = false;
    if (fixed && c.masterGain[q] !== Math.fround(0.01)) valid = false;
    peak = Math.max(peak, c.peak[q]);
    silent += c.silent[q];
    clips += c.clips[q];
    if (c.first[q] >= 0 && first === -1) first = q * 128 + c.first[q];
    if (c.last[q] >= 0) last = q * 128 + c.last[q];
  }
  const trailing = last < 0 ? (end-start)*128 : end*128-last-1;
  return { first, last, peak, clips, silent, trailing, valid:valid && Number.isFinite(peak) };
}

function contribution(sink, start, end) {
  const { columns:c, lanes } = sink;
  const positions = new Map(lanes.map((lane,i) => [lane,i]));
  const activity = lanes.map(() => 0);
  for (let q=start; q<end; q++) for (let i=0; i<lanes.length; i++) {
    const lane = lanes[i];
    if (bit(c.signal,q,lane) && bit(c.direct,q,lane)) activity[i] += 128;
  }
  const valid = changes(c, {start,end}, positions, activity);
  return { activity, valid };
}

export function inspectSignal(sink, fixture, drainEnd, reference) {
  const fixed = ['chains','markers'].includes(fixture), intentionalWarmup = fixture === 'input';
  const c = sink.columns;
  const end = Math.max(0, Math.min(750, Math.floor((drainEnd-sink.first)/128), sink.quanta));
  const stats = masterStats(c, 0, end, fixed);
  const { activity, valid } = contribution(sink, 0, end);
  const { frames, sha256, badSamples } = sink.master;
  const independentChecks = {
    ...(reference && { reference:sha256 === reference }),
    captured:frames === 96000 && end === 750 && /^[0-9a-f]{64}$/.test(sha256),
    bounded:badSamples === 0 && stats.valid && (intentionalWarmup || (stats.peak > 0 && stats.first !== -1)),
    gains:gainsValid(sink, fixed, sink.first + end * 128),
    clips:clipEvidence(c, 0, end) && (!fixed || !stats.clips),
    contribution:valid && (!fixed || activity.every(frames => frames > 0)),
  };
  return {
    frames, sha256, ...(reference && { reference }), intentionalWarmup, peak:stats.peak, clips:stats.clips, firstNonzero:stats.first,
    lastNonzero:stats.last, leadingSilence:stats.first < 0 ? frames : stats.first,
    trailingSilence:stats.trailing, silentFrames:stats.silent, activeFramesByLane:activity,
    independentChecks, matched:Object.values(independentChecks).every(Boolean),
  };
}

export function inspectMix(sink, fixed, range) {
  const start = (range[0]-sink.first)/128;
  const end = (range[1]-sink.first)/128;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > sink.quanta) {
    return { valid:false, silentLanes:0, activity:[] };
  }
  const { activity, valid } = contribution(sink,start,end);
  const stats = masterStats(sink.columns,start,end,fixed);
  const silentLanes = fixed ? activity.filter(n => n === 0).length : 0;
  return { ...stats, activity, silentLanes, valid:valid && stats.valid &&
    clipEvidence(sink.columns,start,end) && gainsValid(sink,fixed,range[1]) };
}
