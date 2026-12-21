// Measure planning separately from browser DSP. Compare full event streams before timing the same inputs.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const [baseline, feature = '.'] = process.argv.slice(2);
if (!baseline) throw Error('Usage: node tests/bench/sweep/planner.mjs BASELINE_WORKTREE [FEATURE_WORKTREE]');
const bars = 512, bar = 3840, tracks = 64, blocks = 1000;
const start = (bars - 5) * bar;

async function engine(root) {
  const bundle = await build({ stdin: {
    contents: "export { Scheduler } from './scheduler.ts'; export { newTrack, emptyProject } from './project.ts';",
    resolveDir: resolve(root, 'packages/engine/src'),
  }, bundle:true, write:false, platform:'node', format:'esm' });
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
}

function project(e, dense, long) {
  const repeats = long ? 128 : 1;
  const p = e.emptyProject();
  const lanes = [], automation = [];
  p.tracks = Array.from({length:tracks}, (_, i) => {
    const track = e.newTrack(i);
    track.id = 'track-' + i;
    track.instrument = {id:'inst-' + i, kind:'poly', params:{cutoff:1000}};
    track.slots[0] = {
      id:'clip-' + i, name:'Sequence', lengthTicks:bar*repeats, notes:Array.from({length:16*repeats}, (_, k) => ({
        tick:k*240, dur:350, pitch:50+(i+k)%14, vel:.75,
      })),
    };
    lanes.push(Array.from({length:dense ? bars : 1}, (_, r) => ({
      id:i+'-'+r, startTick:r*bar, lengthTicks:dense ? bar : bars*bar, offsetTicks:240*(i%4), slot:0,
    })));
    if (dense) automation.push({
      device:track.instrument.id, param:'cutoff',
      points:Array.from({length:bars*4}, (_, k) => ({tick:k*960+(k%4)*19, value:300+37*(k%16)})),
    });
    return track;
  });
  return {...p, swing:.45, arrangement:{ lanes, markers:[], automation, loop:{startTick:start,endTick:bars*bar,on:true} }};
}

function run(e, p, count, hash) {
  const s = new e.Scheduler(p, 48000, 512);
  s.play(start);
  const t = performance.now();
  let events = 0;
  for (let i=0; i<count; i++) {
    if (i===400) s.seek(start + bar*2);
    const plan = s.next();
    for (const list of plan.notes) events += list.length;
    if (hash) hash.update(JSON.stringify({...plan,params:[...plan.params]}));
  }
  assert.ok(events > 0);
  return performance.now() - t;
}

const engines = [await engine(baseline), await engine(feature)];
for (const [dense, long] of [[false,false], [true,false], [false,true]]) {
  const p = project(engines[0], dense, long);
  const hashes = engines.map(e => {
    const hash = createHash('sha256');
    run(e, p, blocks, hash);
    return hash.digest('hex');
  });
  assert.equal(hashes[0],hashes[1], 'Scheduler changed the note, lock, automation or transport stream');
  for (const e of engines) run(e, p, 200);
  const ms = [[],[]];
  for (let trial=0; trial<5; trial++) {
    for (const arm of (trial%2 ? [1,0] : [0,1])) ms[arm].push(+run(engines[arm], p, blocks).toFixed(2));
  }
  console.log(JSON.stringify({tracks,blocks,notes:long ? 2048 : 16,regions:dense?bars:1,points:dense?bars*4:0,sha:hashes[0],baseline:ms[0],feature:ms[1]}));
}
