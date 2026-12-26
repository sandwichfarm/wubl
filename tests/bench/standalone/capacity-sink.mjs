import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { compressColumns } from './capacity-columns.mjs';
import { admissionPhase, barriers, leadIn } from './capacity-edges.mjs';

export const outcomes = ['absent','accepted','replaced','invalid','stale','expired','duplicate','overflow'];
const QUANTUM = 128;
const BLOCK = 512;
const CAPTURE = 96000;

// Per-quantum arrays are populated off the playback path. The default observer
// stores masks and sparse changes, retaining every varying lane and clip bit.
function storage(n, lanes, native) {
  const quanta = n * 4;
  return {
    admission:new Uint8Array(n * lanes), phase:new Uint8Array(n * lanes), margin:new Int32Array(n * lanes),
    generation:new Uint32Array(quanta), present:new Uint32Array(3 * quanta),
    direct:new Uint32Array(3 * quanta), expected:new Uint32Array(3 * quanta),
    signal:new Uint32Array(3 * quanta), quiet:new Uint8Array(quanta),
    peak:new Float32Array(quanta), masterGain:new Float32Array(quanta),
    first:new Int8Array(quanta), last:new Int8Array(quanta), silent:new Uint8Array(quanta),
    queued:new Uint32Array(quanta), clips:new Uint16Array(quanta),
    readMs:new Float64Array(quanta),
    ...(native && { callbackNs:new Float64Array(quanta), observedNs:new Float64Array(quanta),
      queuedBefore:new Uint32Array(quanta), lost:new Uint32Array(quanta), dropped:new Uint32Array(quanta) }),
  };
}

function addAdmission(state, event) {
  const { first, columns:c, lanes, n } = state;
  const { generation, lane, startFrame, frames, consumerCursor, status } = event;
  const phase = admissionPhase(state.edges, event);
  const i = (startFrame - first) / BLOCK;
  if (i < 0 || i >= n) return;
  const owner = state.owners.get(lane);
  const code = outcomes.indexOf(status);
  if (!Number.isInteger(i) || frames !== BLOCK || owner === undefined || code <= 0 ||
      !Number.isSafeInteger(consumerCursor) || !Number.isSafeInteger(startFrame)) {
    state.bad.push({lane, startFrame, frames, consumerCursor, status});
    return;
  }
  const position = i * lanes.length + owner;
  const delta = startFrame - consumerCursor;
  assert(Number.isSafeInteger(delta) && Math.abs(delta) <= 0x7fffffff);
  if (phase === 5) {
    state.afterDrain.push(position, generation, code, delta);
    return;
  }
  if (c.admission[position]) {
    state.repeated.push([i, lane, generation, code, consumerCursor]);
    return;
  }
  if (code === 1 || code === 2) state.firstEnqueue ??= {
    generation, lane, startFrame, consumerCursor, readMs:event.readMs ?? null,
  };
  c.admission[position] = code;
  c.phase[position] = phase;
  c.margin[position] = delta;
  state.incarnation ??= generation;
  if (state.incarnation !== generation) state.changed.push([position, generation]);
}

function addGains(state, { consumedFrame, generation, values }) {
  assert.equal(values.length, 146);
  const change = { consumedFrame, generation, values:[...values] };
  if (consumedFrame <= state.first) state.gains[0] = change;
  else if (consumedFrame < state.last) state.gains.push(change);
}

function changes(state, q, i) {
  for (const entry of q.signalIntervals ?? []) {
    assert.equal(entry.length, 5);
    state.activity.push(i, ...entry);
  }
  if (q.clipMasks) state.clipped.push(i, ...q.clipMasks[0], ...q.clipMasks[1]);
  if (q.coverage) for (const lane of state.lanes) {
    const coverage = q.coverage[lane];
    if (coverage && coverage !== QUANTUM) state.partial.push([i, lane, coverage]);
  }
}

function addMaster(state, q) {
  const offset = q.consumedFrame - state.first;
  if (offset >= CAPTURE || !q.master) return;
  assert.equal(q.master.length, 2 * QUANTUM);
  const frames = Math.min(QUANTUM, CAPTURE - offset);
  if (offset !== state.captured) state.gaps++;
  const input = q.master.subarray(0, frames * 2);
  let first = -1, last = -1, silent = 0;
  for (let j=0; j<frames; ++j) {
    const l = input[2*j], r = input[2*j+1];
    if (!(Math.abs(l) <= 1 && Math.abs(r) <= 1)) state.badSamples++;
    if (l === 0 && r === 0) silent++;
    else {
      if (first < 0) first = j;
      last = j;
    }
  }
  if (first !== q.first || last !== q.last || silent !== q.silent) state.badSamples++;
  state.hash.update(input);
  state.captured += frames;
}

function addNative(state, q, i) {
  const c = state.columns;
  c.callbackNs[i] = q.callbackNs;
  c.observedNs[i] = q.observedNs;
  c.queuedBefore[i] = q.queuedBefore;
  c.lost[i] = q.lost;
  c.dropped[i] = q.dropped;
}

function addQuantum(state, q) {
  const i = (q.consumedFrame - state.first) / QUANTUM;
  if (i < 0) return leadIn(state.edges, q);
  if (i >= state.n * 4) return;
  assert(Number.isInteger(i) && q.frames === QUANTUM && q.generation > 0);
  const c = state.columns;
  if (i !== state.quanta || c.generation[i]) state.gaps++;
  state.quanta++;
  c.generation[i] = q.generation;
  for (const key of ['present','signal','expected','direct']) c[key].set(q[key], 3 * i);
  for (const key of ['first','last','silent','queued','clips','peak','masterGain']) c[key][i] = q[key];
  c.quiet[i] = Number(!!q.quiet || q.quietUntil > q.consumedFrame);
  assert(Number.isFinite(q.readMs));
  c.readMs[i] = q.readMs;
  if (state.native) addNative(state, q, i);
  changes(state, q, i);
  addMaster(state, q);
}

function serialize(state) {
  const { first, lanes, gains, partial, repeated, changed, bad, gaps, quanta, incarnation } = state;
  const columns = compressColumns({
    ...state.columns, activity:Uint32Array.from(state.activity), clipped:Uint32Array.from(state.clipped),
    afterDrain:Int32Array.from(state.afterDrain),
  });
  const master = { frames:state.captured, badSamples:state.badSamples, sha256:state.hash.digest('hex') };
  return { first, lanes, gains, partial, repeated, changed, bad, gaps, quanta, incarnation,
    master, columns, edges:state.edges, firstEnqueue:state.firstEnqueue };
}

export function createSink({ graph, native=false, onQuantum }) {
  const { firstFrame:first, length:n, roster } = graph;
  const lanes = [...new Set(roster.map(({lane}) => lane))];
  assert(lanes.every(lane => Number.isInteger(lane) && lane >= 0 && lane < 73));
  const owners = new Map(lanes.map((lane, i) => [lane, i]));
  const state = {
    first, n, last:first + n * BLOCK, native, lanes, owners, columns:storage(n, lanes.length, native),
    activity:[], clipped:[], gains:[], partial:[], repeated:[], changed:[], bad:[],
    edges:barriers(graph,native), afterDrain:[],
    hash:createHash('sha256'), captured:0, badSamples:0, gaps:0, quanta:0,
  };
  return {
    admit:event => addAdmission(state, event),
    gains:event => addGains(state, event),
    quantum(event) {
      addQuantum(state, event);
      onQuantum?.(event);
    },
    result:() => serialize(state),
  };
}
