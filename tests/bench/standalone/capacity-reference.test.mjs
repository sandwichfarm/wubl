import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { endianness } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';
import { graphFixture } from './capacity-fixtures.mjs';
import { replayObservation } from './capacity-observation.mjs';
import { expectedMaster } from './capacity-reference.mjs';

// The independent renderer bypasses the scheduler, bridges, dispatch, device
// wrappers, bus graph, mixer and recorder. Only the two DSP definitions are
// shared. It neither consumes nor inspects application captures.
const frames = 96000;
async function definitions() {
  const bundle = await build({
    stdin:{
      contents:`export { definition as acid } from './devices/acid/src/device.ts';
        export { definition as fx } from './devices/fx-saturate/src/device.ts';`,
      resolveDir:resolve(import.meta.dirname,'../../..'), loader:'ts',
    },
    bundle:true, format:'esm', platform:'node', write:false, treeShaking:true,
  });
  const source = Buffer.from(bundle.outputFiles[0].contents).toString('base64');
  return import('data:text/javascript;base64,' + source);
}

function processor(definition, values) {
  const proc = definition.create({ sampleRate:48000, blockFrames:512, samples:new Map() });
  for (const spec of definition.params) proc.param(spec.id,spec.default);
  for (const [id,value] of Object.entries(values)) proc.param(id,value);
  return proc;
}

// One 4/4 bar starts at the seek point. At 120 bpm, one tick is 25 frames.
// The starter project's 40% swing delays the third note by 48 ticks.
// The marker replay has a single note, delayed independently per lane.
function render({acid, fx}, pitch, marker) {
  const synth = processor(acid,{ wave:0, tune:0, slide:20, cutoff:960, reso:.4, envmod:.5, drive:.25, poles:1 });
  const insert = processor(fx,{ drive:8, mix:75 });
  const input = new Float32Array(frames*2), out = new Float32Array(frames*2);
  synth.render(input,0,frames); // Settle the idle cutoff smoother.
  assert(input.every(x => x === 0));
  synth.panic();
  const notes = marker ? [[0,48]] : [[0,48],[3000,55],[7200,60],[9000,63]];
  const length = marker ? 60000 : 75000;
  let at = 0;
  for (const [on,key] of notes) {
    synth.render(input,at,on-at);
    synth.noteOn(pitch+key,.75);
    at = on;
  }
  for (const [on,key] of notes) {
    const off = on+length;
    synth.render(input,at,off-at);
    synth.noteOff(pitch+key);
    at = off;
  }
  synth.render(input,at,frames-at);
  insert.render(out,0,frames,{input});
  return out;
}

function masterDigest(inputs, {fixture, count, native}) {
  const sum = new Float32Array(frames*2);
  const gain = Math.fround(10 ** (-12 / 20));
  for (let lane=0; lane<count/2; lane++) {
    const track = inputs[lane%5];
    const start = fixture === 'markers' ? 2*(200+300*lane) : 0;
    for (let i=start; i<sum.length; i++) {
      const term = track[i-start]*gain;
      sum[i] += native ? Math.fround(term) : term;
    }
  }
  const master = native ? Math.fround(.01) : .01;
  for (let i=0; i<sum.length; i++) sum[i] = Math.max(-1,Math.min(1,sum[i]*master+0));
  assert.equal(sum.byteLength,768000);
  return createHash('sha256').update(sum).digest('hex');
}

test('direct DSP and analytic note positions regenerate every locked host and lane-marker reference', async () => {
  assert.equal(endianness(),'LE');
  const dsp = await definitions();
  for (const fixture of ['chains','markers']) {
    const inputs = Array.from({length:5}, (_,pitch) => render(dsp,pitch,fixture === 'markers'));
    for (const count of [16,32,64,96]) for (const native of [true,false]) {
      const config = {fixture,count,native};
      assert.equal(masterDigest(inputs,config),expectedMaster(config),JSON.stringify(config));
    }
  }
});

test('wrong host PCM cannot pass even with healthy ownership, masks, gains and counters', () => {
  const graph = graphFixture({ arm:'I', count:16, target:'browser' });
  assert.equal(replayObservation(graph).pcm.independentChecks.reference,true);
  graph.sink.master.sha256 = expectedMaster({...graph.config,native:true});
  const result = replayObservation(graph);
  assert.equal(result.coverageComplete,true);
  assert.equal(result.cleanFromStart,false);
  assert.deepEqual(result.flags,['startup-pcm']);
  assert.equal(result.pcm.independentChecks.reference,false);
  assert.equal(result.pcm.matched,false);
  assert.throws(() => expectedMaster({...graph.config,count:15}), /Unknown fixed score/);
  assert.equal(expectedMaster({...graph.config,fixture:'workload'}), undefined);
  assert.equal(replayObservation({...graph, version:1}).pcm.reference,undefined);
  assert.throws(() => replayObservation({...graph, version:3}), /Unknown graph version/);
});
