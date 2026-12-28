// Synthetic receipts for operator and observer tests. No browser process,
// comparison, publication or application command consumes these fixtures.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compressColumns } from './capacity-columns.mjs';
import { replayObservation } from './capacity-observation.mjs';
import { expectedMaster } from './capacity-reference.mjs';
import { barriers } from './capacity-edges.mjs';

const first = 49152, origin = 1700000000000;
const gain = Math.fround(10 ** (-12 / 20));
const script = 'b'.repeat(64), pin = 'c'.repeat(64);

function phase(q, time) {
  const frame = first + q*128;
  return { frame, pageMs:time, epochMs:origin+time, web:{ frame, pageMs:time, skewMs:0.1 },
    xruns:0, skipped:0, lost:0, stopped:0, degraded:0 };
}

function route({ arm, count, workerMode, relay }) {
  const eligible = 'IPR'.includes(arm) ? count / 2 : arm === 'M' ? count / 4 : 0;
  const selected = Array.from({length:eligible}, (_,i) => 'ref-fx-'+i);
  const pins = [];
  if (eligible >= (workerMode === 'force-four' ? 16 : workerMode === 'policy' ? 32 : Infinity)) {
    for (let k=0; k<4; k++) {
      const index = Math.floor(k*eligible/4);
      pins.push({ index, id:selected[index], hash:pin, script });
    }
  }
  const channels = relay ? count : 0;
  const relays = { sent:channels*1300, returned:channels*1300, channels, faults:0, pending:0,
    endpoints:{local:count, remote:0} };
  return { admission:{ selected, pins, readyMs:180 }, relays };
}

function masks(rows, lanes) {
  const words = new Uint32Array(3*rows);
  for (let i=0; i<rows; i++) for (const lane of lanes) words[i*3+(lane>>>5)] |= 1 << (lane&31);
  return words;
}

function clockSeries(n, interval, offset) {
  return Float64Array.from({ length:n }, (_,i) => i*interval/48+offset);
}

function graphOf(n, count, lanes, marks, relays) {
  const roster = Array.from({length:count}, (_,binding) => ({
    lane:Math.floor(binding/2), binding, direct:true, slot:binding%2,
    id:(binding%2 ? 'ref-fx-' : 'ref-acid-')+Math.floor(binding/2), kind:binding%2 ? 'fx-saturate' : 'acid',
  }));
  const columns = {
    planned:new Uint8Array(n).fill(1), done:new Uint16Array(n).fill(count),
    failures:new Uint8Array(n), notes:new Uint16Array(n).fill(1),
    stages:new Uint8Array(count*n).fill(63), submitted:masks(n,lanes),
    dispatch:clockSeries(n,512,5), commit:clockSeries(n,512,7), submit:clockSeries(n,512,7.2),
    cursor:Float64Array.from({length:n}, (_,i) => first+i*512-1664),
    notified:Float64Array.from({length:n}, (_,i) => first+i*512-2048),
  };
  return { firstFrame:first, length:n, count, clockStepMs:0.1, timeOrigin:origin, roster, columns,
    failures:{stale:0,timeout:0,duplicate:0,cancelled:0,rejected:0,overflow:0},
    marks, pressedAt:0, firstAccepted:6, relay:relays };
}

function sinkOf(n, lanes, native) {
  const q = n*4, mask=masks(q,lanes);
  const columns = {
    admission:new Uint8Array(n*lanes.length).fill(1), margin:new Int32Array(n*lanes.length).fill(1280),
    generation:new Uint32Array(q).fill(1), expected:mask, direct:mask.slice(), signal:mask.slice(), present:mask.slice(),
    activity:new Uint32Array(0), clipped:new Uint32Array(0), first:new Int8Array(q), last:new Int8Array(q).fill(127),
    quiet:new Uint8Array(q), silent:new Uint8Array(q), queued:new Uint32Array(q), clips:new Uint16Array(q),
    masterGain:new Float32Array(q).fill(0.01), peak:new Float32Array(q).fill(0.25),
    readMs:clockSeries(q,128,40), ...(native && {queuedBefore:new Uint32Array(q)}),
  };
  const gains = [{ consumedFrame:first, generation:1, values:Array(146).fill(gain) }];
  return { first, lanes, gains, columns, quanta:q, incarnation:1, partial:[], repeated:[], changed:[], bad:[],
    gaps:0, master:{frames:96000, sha256:'d'.repeat(64), badSamples:0} };
}

function cuts({graph, sink, receipt, config}) {
  const { columns:c, lanes } = sink;
  const marks = Object.values(graph.marks);
  for (const mark of marks) mark.web.attempted = 0;
  let received = 0;
  c.phase = c.admission.map((status,j) => {
    if (!status) return 0;
    received++;
    const time = first + Math.floor(j/lanes.length)*512 - c.margin[j];
    let section = 1;
    for (const mark of marks) {
      if (mark.frame <= time) section++;
      else mark.web.attempted++;
    }
    return section;
  });
  c.afterDrain = new Int32Array(0);
  sink.edges = barriers(graph,config.native);
  sink.edges.received = received;
  receipt[config.native ? 'receipts' : 'writes'] = received;
}

export function graphFixture(job, { workerMode='main', mutate } = {}) {
  const { count, target, arm } = job;
  const seconds = { sustained:300, diagnostics:34 }[job.kind] ?? 15;
  const native = target === 'desktop';
  const fixture = {input:'input', startup:'workload', workload:'workload'}[job.kind] ?? 'chains';
  const config = { arm, seconds, count, workerMode, native, relay:arm === 'R', fixture };
  const { admission, relays } = route(config);
  const end = 750 + seconds*375, drain = end+94, n = Math.ceil(drain/4);
  const lanes = Array.from({length:count/2}, (_,i) => i);
  const marks = {
    play:phase(-15,0), 'steady-start':phase(750,2040), 'steady-end':phase(end,2040+seconds*1000),
    'drain-end':phase(drain,2040+seconds*1000+250),
  };
  const receipt = { lastMs:marks['drain-end'].pageMs + 500, cursor:first + n*512 + 24000,
    clock:{cursorFrames:128,maxSkewMs:0.1}, cursorStepFrames:128, skewBoundMs:0.2 };
  const graph = graphOf(n,count,lanes,marks,relays), sink = sinkOf(n,lanes,native);
  sink.master.sha256 = expectedMaster(config) ?? sink.master.sha256;
  const record = { version:2, config, graph, sink, admission, receipt };
  mutate?.(record);
  cuts(record);
  graph.columns = compressColumns(graph.columns);
  sink.columns = compressColumns(sink.columns);
  return record;
}

export function writeGraphFixture(dir, job, options={}) {
  const record = graphFixture(job, options);
  mkdirSync(dir, {recursive:true});
  writeFileSync(join(dir,'graph.json'), JSON.stringify(record));
  return replayObservation(record);
}
