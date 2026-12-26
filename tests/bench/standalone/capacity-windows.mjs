import assert from 'node:assert/strict';

export const phases = ['play','steady-start','steady-end','drain-end'];

// First unconsumed quantum at a particular monotonic instant. Native callbacks
// begin on this reference and the startup phase can start before the first note.
function nextFrame({ first, columns, quanta }, pageMs) {
  let lo = 0, hi = quanta;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (columns.readMs[mid] < pageMs) lo = mid + 1;
    else hi = mid;
  }
  return first + lo * 128;
}

function clockSkew(graph, receipt, native) {
  if (!Number.isFinite(graph.clockStepMs) || graph.clockStepMs <= 0) return null;
  if (!native) {
    const skew = Math.max(receipt.skewBoundMs, ...phases.map(name => graph.marks[name].web.skewMs));
    return Number.isFinite(skew) && skew >= 0 ? skew + graph.clockStepMs : null;
  }
  const drift = Math.max(...phases.map(name => {
    const { epochMs, pageMs } = graph.marks[name];
    return Math.abs(epochMs - (graph.timeOrigin + pageMs));
  }));
  const bound = receipt.clock.maxSkewMs + drift + graph.clockStepMs + 1;
  return Number.isFinite(bound) && bound >= 0 ? bound : null;
}

function inventoryAt(sink, frame, phase) {
  const { columns:c, lanes, first } = sink;
  let frames = 0, blocks = 0;
  // Measure accepted future material and split the block containing the edge.
  // This is a separate quantity from a pipe or browser message queue.
  const row = Math.max(0, Math.floor((frame - first) / 512));
  for (let j=row * lanes.length; j<c.admission.length; j++) {
    if (c.admission[j] !== 1 && c.admission[j] !== 2) continue;
    const start = first + Math.floor(j/lanes.length) * 512;
    const known = phase > 0 && c.phase;
    if (known ? c.phase[j] > phase : start - c.margin[j] >= frame) continue;
    blocks++;
    frames += start + 512 - Math.max(start, frame);
  }
  const qi = (frame-first) / 128;
  const invisible = sink.edges && !sink.edges.native;
  const queued = invisible ? null : c.queuedBefore?.[qi] ?? c.queued[qi-1] ?? null;
  return { frame, blocks, frames, queued };
}

export function windows(graph, sink, config, receipt) {
  const { marks, firstFrame } = graph;
  const { native, seconds, fixture } = config;
  const edges = {};
  let previous = -Infinity;
  for (const phase of phases) {
    const mark = marks[phase];
    assert(Number.isFinite(mark.pageMs) && mark.pageMs > previous, 'Missing or reversed phase boundary');
    previous = mark.pageMs;
    const frame = native ? nextFrame(sink, mark.pageMs) : mark.web.frame;
    assert(Number.isSafeInteger(frame) && frame >= 0 && frame % 128 === 0);
    edges[phase] = frame;
  }
  const start = edges['steady-start'], observedEnd = edges['steady-end'];
  const end = fixture === 'chains' ? start + seconds * 48000 : observedEnd;
  const drainEnd = edges['drain-end'];
  const inventory = Object.fromEntries(Object.entries({ ...edges, exactEnd:end })
    .map(([name, frame]) => [name, inventoryAt(sink, frame, phases.indexOf(name)+1)]));
  const skewBoundMs = clockSkew(graph, receipt, native);
  const beyond = Math.abs(observedEnd - end) - 512;
  const journalComplete = !native || (receipt.lastMs >= marks['drain-end'].pageMs && receipt.cursor >= drainEnd);
  const targetCovered = journalComplete && firstFrame >= 0 && start > firstFrame && start < end && end <= drainEnd &&
    drainEnd <= firstFrame + sink.quanta * 128 && drainEnd <= firstFrame + graph.length * 512;
  return {
    edges, inventory, skewBoundMs, targetCovered, deviation:observedEnd-end,
    aligned:skewBoundMs !== null && beyond <= 2 * skewBoundMs * 48,
    ranges:{ startup:[firstFrame,start], steady:[start,end], drain:[end,drainEnd] },
  };
}

export function percentiles(values) {
  if (!values.length) return { count:0, min:null, p01:null, p50:null, p95:null, p99:null, max:null };
  const sorted = values.toSorted((a,b) => a-b);
  const at = p => sorted[Math.ceil(sorted.length * p)-1];
  return { count:sorted.length, min:sorted[0], p01:at(.01), p50:at(.5), p95:at(.95), p99:at(.99), max:sorted.at(-1) };
}

export function bit(mask, i, lane) {
  return !!(mask[i*3 + (lane >>> 5)] & (1 << (lane & 31)));
}
