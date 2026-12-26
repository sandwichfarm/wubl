import assert from 'node:assert/strict';
import { expandColumns, expandGraph } from './capacity-columns.mjs';
import { inspectInterval } from './capacity-coverage.mjs';
import { inspectMix, inspectSignal } from './capacity-signal.mjs';
import { windows } from './capacity-windows.mjs';
import { expectedMaster } from './capacity-reference.mjs';
import { barriers } from './capacity-edges.mjs';

function checkReceipts({ edges, columns }, {graph, config, receipt}) {
  const expected = barriers(graph,config.native);
  assert.equal(edges.native,config.native);
  assert.deepEqual(edges.cuts,expected.cuts);
  assert.equal(edges.start,expected.start);
  assert(Number.isSafeInteger(edges.received) && edges.received >= 0);
  if (!edges.native) assert(edges.cuts.every(value=>Number.isSafeInteger(value) && value <= edges.received));
  assert.equal(columns.phase.length, columns.admission.length);
  assert.equal(columns.afterDrain.length % 4,0);
  assert.equal(edges.received, edges.native ? receipt.receipts : receipt.writes);
  assert(columns.phase.every((p,i) => columns.admission[i] ? p >= 1 && p <= 4 : !p));
}

function restoreSink(record) {
  const { graph, sink } = record;
  const columns = expandColumns(sink.columns);
  const n = graph.length * 4;
  assert.equal(sink.first, graph.firstFrame);
  assert.deepEqual(sink.lanes, [...new Set(graph.roster.map(x => x.lane))]);
  assert(Number.isInteger(sink.quanta) && sink.quanta >= 0 && sink.quanta <= n);
  for (const key of ['generation','readMs','quiet','peak','masterGain','first','last','silent','queued','clips']) {
    assert.equal(columns[key].length,n);
  }
  for (const key of ['present','signal','expected','direct']) assert.equal(columns[key].length,n*3);
  assert.equal(columns.admission.length, graph.length*sink.lanes.length);
  assert.equal(columns.margin.length, columns.admission.length);
  if (record.version === 2) assert(sink.edges, 'Missing admission phase evidence');
  if (sink.edges) checkReceipts({edges:sink.edges, columns},record);
  const coverage = new Map(sink.partial.map(([q,lane,value]) => [q*73+lane,value]));
  return { ...sink, columns, coverage };
}

function relayMatches(relays, relay, config) {
  if (relays.faults || relays.pending || relays.endpoints?.remote) return false;
  if (!relay) return relays.sent === 0 && relays.returned === 0;
  return config.arm === 'R' && relays.sent > 0 && relays.sent === relays.returned &&
    relays.channels === config.count;
}

function placementOf({ admission, graph, config }) {
  const { workerMode, relay } = config;
  const relays = graph.relay ?? {sent:0, returned:0, pending:0, faults:0};
  const { selected, pins:workerPins } = admission;
  const indices = workerPins.map(p => p.index);
  const eligible = selected.length;
  const threshold = {main:Infinity,policy:32,'force-four':16}[workerMode];
  const expectedWorkers = eligible >= threshold ? 4 : 0;
  const expected = Array.from({length:expectedWorkers}, (_, k) => Math.floor(k*eligible/4));
  const qualified = (workerMode !== 'force-four' || expectedWorkers === 4) &&
    new Set(selected).size === eligible && workerPins.length === expectedWorkers &&
    workerPins.every(({id,index,hash,script},i) => index === expected[i] && selected[index] === id &&
      /^[0-9a-f]{64}$/.test(script) && /^[0-9a-f]{64}$/.test(hash)) &&
    relayMatches(relays, relay, config) && relay === (config.arm === 'R');
  return { workers:workerPins.length, expectedWorkers, eligible, indices, workerPins, relay, relays, qualified };
}

function initialProcessing({firstStages,pressedAt}, {firstEnqueue}) {
  if (!firstStages) return {};
  const initialStageMs = Object.fromEntries(Object.entries(firstStages)
    .map(([stage,time]) => [stage,time === null ? null : time - pressedAt]));
  const firstEnqueueMs = firstEnqueue?.readMs == null ? null : firstEnqueue.readMs - pressedAt;
  return { initialStageMs, firstEnqueue:firstEnqueue ?? null, firstEnqueueMs };
}

function startup(graph, pcm, sink, config) {
  const { pressedAt:play, marks, firstAccepted, firstFrame } = graph;
  const q = Math.floor(pcm.firstNonzero / 128);
  const firstResultMs = firstAccepted >= 0 ? firstAccepted - play : null;
  const firstAudioMs = q < 0 ? null : sink.columns.readMs[q] + (pcm.firstNonzero % 128)/48 - play;
  let nominalFirstAudioMs = null;
  if (q >= 0 && !config.native) {
    const { frame, pageMs } = marks.play.web;
    nominalFirstAudioMs = pageMs + (firstFrame + pcm.firstNonzero - frame)/48 - play;
  }
  return { ...initialProcessing(graph,sink), firstResultMs, firstAudioMs, nominalFirstAudioMs, pressedAt:play,
    firstPlanMs:graph.length ? graph.columns.dispatch[0]-play : null };
}

function phasesOf(graph, sink, w, fixed) {
  const measured = {};
  for (const [phase, range] of Object.entries(w.ranges)) {
    const part = inspectInterval({graph,sink,fixed}, range);
    part.mix = inspectMix(sink,fixed, range);
    part.failures.silent = part.mix.silentLanes;
    measured[phase] = part;
  }
  return measured;
}

function graphFaults(graph) {
  const flags = [];
  if (Object.values(graph.failures).some(Boolean)) flags.push('graph-failure');
  if (Object.values(graph.marks).some(mark => mark.stopped > 0 || mark.degraded > 0)) flags.push('degraded');
  const begin = graph.marks.play, end = graph.marks['drain-end'];
  if (end.xruns !== begin.xruns || begin.lost !== end.lost || end.skipped !== begin.skipped) flags.push('scheduler');
  if (new Set(graph.roster.map(stage => stage.binding)).size !== graph.count) flags.push('binding');
  return flags;
}

function phaseFlags(measured, fixed) {
  const flags = [];
  for (const [phase, part] of Object.entries(measured)) {
    if (!part.mix.valid || part.expectedMissing || part.wrongRoute || part.unprimed) flags.push(phase+'-mix');
    if (fixed && part.quietQuanta) flags.push(phase+'-quiet');
    if (Object.values(part.failures).some(Boolean)) flags.push(phase+'-failure');
    if (part.rows !== part.dispatch.count || part.rows !== part.headroom.count) flags.push(phase+'-incomplete');
  }
  return flags;
}

function flagsFor({ graph, sink, w, placement, pcm, fixed }, measured) {
  const flags = graphFaults(graph);
  const last = (w.ranges.drain[1]-sink.first) / 128;
  if (!w.targetCovered || !w.aligned) flags.push('clock-boundary');
  if (w.skewBoundMs === null || w.skewBoundMs > 512/48) flags.push('clock-unverified');
  if (!placement.qualified) flags.push('placement');
  if (sink.gaps || sink.partial.length || sink.bad.length || sink.repeated.length) flags.push('sink-observation');
  if (!sink.incarnation || sink.changed.length ||
      sink.columns.generation.subarray(0,last).some(id => id !== sink.incarnation)) flags.push('generation');
  if (!pcm.matched) flags.push('startup-pcm');
  return flags.concat(phaseFlags(measured,fixed));
}

function edgeFacts(sink, fixed, flags) {
  if (!sink.edges) return {};
  const { leadIn } = sink.edges;
  if (fixed && leadIn.firstSignal !== null) flags.push('pre-roll-signal');
  if (sink.columns.phase.includes(1)) flags.push('prior-admission');
  return { leadIn, afterDrain:sink.columns.afterDrain.length/4 };
}

function facts(phase) {
  const { stages, failures, stageFrames, consumedFrames, dispatch, headroom } = phase;
  return {
    stages, failures, stageFrames, consumedFrames,
    p50DispatchMs:dispatch.p50, p95DispatchMs:dispatch.p95, p99DispatchMs:dispatch.p99, maxDispatchMs:dispatch.max,
    p01HeadroomFrames:headroom.p01, minHeadroomFrames:headroom.min,
  };
}

// A clean observation cannot promote a dirty application trial. The caller
// separately checks application diagnostics, process coverage, PCM parity and
// the independent registry of worker digests.
export function replayObservation(record) {
  const { version, config, receipt, admission } = record;
  assert.ok(version === 1 || version === 2, 'Unknown graph version');
  assert.equal(config.count, record.graph.count);
  const graph = expandGraph(record.graph), sink = restoreSink(record);
  const fixed = ['chains','markers'].includes(config.fixture);
  const w = windows(graph, sink, config, receipt);
  const reference = version === 2 ? expectedMaster(config) : undefined;
  const pcm = inspectSignal(sink, config.fixture, w.ranges.drain[1], reference);
  const placement = placementOf(record);
  const measured = phasesOf(graph, sink, w, fixed);
  const flags = flagsFor({graph,sink,w,placement,pcm,fixed}, measured);
  const actualLeadFrames = Math.max(...Object.values(measured).map(phase => phase.actualLead ?? -1));
  if (fixed && actualLeadFrames > (config.native ? 2560 : 2432)) flags.push('excess-lead');
  const coverageComplete = w.targetCovered && w.aligned && !sink.gaps && !sink.partial.length &&
    Object.values(measured).every(p => p.rows > 0 && p.dispatch.count === p.rows && p.headroom.count === p.rows &&
      p.consumedFrames === p.endFrame-p.startFrame && !p.failures.missing);
  return {
    ...facts(measured.steady), ...startup(graph,pcm,sink,config), ...edgeFacts(sink,fixed,flags),
    coverageComplete, cleanFromStart:coverageComplete && !flags.length,
    readyMs:admission.readyMs, clockStepMs:graph.clockStepMs,
    cursorStepFrames:config.native ? receipt.clock.cursorFrames : receipt.cursorStepFrames,
    skewBoundMs:w.skewBoundMs, pcm, placement, actualLeadFrames, flags, faults:graph.failures,
    phases:measured, inventory:w.inventory, boundaryDeviationFrames:w.deviation,
  };
}
