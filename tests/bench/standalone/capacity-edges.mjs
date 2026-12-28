import assert from 'node:assert/strict';
import { phases } from './capacity-windows.mjs';

// Each worklet barrier reports the number of earlier writes in its FIFO.
// Native receipts carry calibrated monotonic times at the actual admission.
// Do not compare the wall clock of a message sender to a guessed queue time.
export function barriers(graph, native) {
  if (!graph.marks) return null;
  const cuts = phases.map(phase => {
    const mark = graph.marks[phase];
    return native ? mark.pageMs : mark.web.attempted;
  });
  assert(cuts.every((value,i) => Number.isFinite(value) && value >= 0 && (!i || value >= cuts[i-1])));
  return {
    cuts, native, received:0,
    start:native ? cuts[0] : graph.marks.play.web.frame,
    leadIn:{quanta:0, noWrite:0, silent:0, quiet:0, firstSignal:null, lastSignal:null, peak:0},
  };
}

export function admissionPhase(edges, event) {
  if (!edges) return 2;
  const { cuts, received, native } = edges;
  edges.received++;
  const point = native ? event.readMs : received;
  assert(Number.isFinite(point));
  if (point < cuts[0]) return 1;
  if (point < cuts[1]) return 2;
  if (point < cuts[2]) return 3;
  return point < cuts[3] ? 4 : 5;
}

// Between Play and the first scheduled interval, a silent transport gap is
// permissible. Preserve any observed signal here, including leftover audition.
export function leadIn(edges, q) {
  if (!edges || (edges.native ? q.readMs : q.consumedFrame) < edges.start) return;
  const lead = edges.leadIn;
  lead.quanta++;
  if (!q.present.some(Boolean)) lead.noWrite++;
  lead.silent += q.silent;
  if (q.quiet || q.quietUntil > q.consumedFrame) lead.quiet++;
  if (q.first >= 0) lead.firstSignal ??= q.consumedFrame+q.first;
  if (q.last >= 0) lead.lastSignal = q.consumedFrame+q.last;
  lead.peak = Math.max(lead.peak,q.peak);
}
