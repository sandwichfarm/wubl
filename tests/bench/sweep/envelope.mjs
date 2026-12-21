// Compare bundled instruments and stereo effects. Check every stereo sample first.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const [baseline, feature = '.'] = process.argv.slice(2);
if (!baseline) throw Error('Usage: node tests/bench/sweep/envelope.mjs BASELINE_WORKTREE [FEATURE_WORKTREE]');
const frames = 512;
const trials = Number(process.env.TRIALS ?? 5);
assert.ok(Number.isInteger(trials) && trials > 0 && trials <= 100);
const patch = process.env.PATCH ?? 'default';
const kind = process.env.DEVICE ?? 'poly';
const patches = {
  poly: ['expressive','bass','strikes','unison'], acid: ['expressive','steady','filter','glide'],
  keys: ['expressive'], drums: ['pile','idle'], dust: [],
  'fx-saturate': ['static'], 'fx-tape': ['static'], 'fx-reverb': [], 'fx-delay': [],
};
assert.ok(Object.hasOwn(patches,kind) && (patch==='default' || patches[kind].includes(patch)),
  'Unsupported device or patch '+kind+'/'+patch);
async function processor(root) {
  const bundle = await build({ entryPoints:[resolve(root,'devices',kind,'src/device.ts')],
    nodePaths:[resolve('packages/sdk/node_modules')],
    bundle:true, write:false, platform:'node', format:'esm', minify:true });
  return (await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))).definition;
}
function drumHits(device,b) {
  if (patch==='pile') {
    if (b%37===0) for (let v=0;v<8;v++) device.noteOn(36+v,(12-v)/12);
  } else if (patch==='idle') {
    if (b===2 || b===200) device.noteOn(38,.83);
  } else {
    if (b%48===0) { device.noteOn(36,.97); device.noteOn(40,.81); device.noteOn(38,.91); }
    if (b%24===12) device.noteOn(38,.72);
    if (b%48===24) device.noteOn(37,.84);
    if (b%103===62) device.noteOn(39,.85);
  }
  if (b%37===0) { device.param('kick_drive',b%101); device.param('width',b%98); }
}
function acidNotes(device,b) {
  if (patch==='steady') {
    if (!b) device.noteOn(36,.8);
    if (b%67===0) device.param('wave',b%2);
    if (b===147) device.param('tune',.75);
    if (b===381) device.param('tune',-.5);
    return;
  }
  if (!b) { device.param('slide',240); device.noteOn(36,.8); }
  if (b%8===1) device.noteOn(43+b%23,.9);
  if (b%8===6) device.noteOff(43+(b-5)%23);
  if (b%29===0) device.param('wave',b%2);
}
function keysControls(device,b) {
  if (patch === 'expressive' && b%11===0) {
    device.param('model', (b/11)%3);
    device.param('tone', b%101);
    device.param('decay', 200+(b%83)*88);
    device.param('release', 5+b*3);
    device.param('trem', (b%8)*10);
    device.param('rate', 1+(b%33)*.4);
    device.param('detune', (b%15)+.25);
    device.param('hammer', b%91);
    device.param('spread', (3*b)%101);
    device.param('drive', b%51);
  }
}

function acidControls(device,b) {
  if (patch === 'filter' && b%13===0) {
    device.param('wave', b%2);
    device.param('poles', 1);
    device.param('drive', b%33 / 32);
    device.param('reso', b%21 / 20);
    device.param('envmod', b%57 / 56);
    device.param('cutoff', 70 + 45*(b%167));
  }
  if (patch === 'expressive' && b%13===0) {
    device.param('wave', b%2);
    device.param('tune', b%25-12);
    device.param('slide', 20 + b%240);
  }
}

function polyControls(device,b) {
  if (patch === 'unison' && b%57===0) {
    device.param('unison', b===114 ? 0 : 1);
    device.param('detune', b%44);
    device.param('tune2', b%33-16);
  }
  if (patch === 'bass' && b%63===0) {
    device.param('wave1', 3);
    device.param('wave2', 2);
    device.param('noise', 0);
    device.param('sub', b===126 ? 20 : 0);
  }
  if (patch === 'expressive' && b%9===0) {
    device.param('wave1', (b/9)%4);
    device.param('wave2', ((b/9)+1)%4);
    device.param('detune', (b%45)+.25);
    device.param('tune2', (b%49)-24);
    device.param('glide', b%117);
    device.param('unison', b%2);
    device.data({action:'expression',note:36,bend:b%16-8,slide:b%3-1,pressure:(b%20)/20});
  }
}

function render(def, sampleRate, blocks, hash) {
  const device = def.create({ sampleRate, blockFrames:frames, samples:new Map() });
  const samples = new Float32Array(frames*2);
  for (const spec of def.params) device.param(spec.id, spec.default);
  const started = process.cpuUsage();
  let active = 0;
  for (let b=0; b<blocks; b++) {
    if (kind==='keys') keysControls(device,b);
    if (kind==='acid') acidControls(device,b);
    if (kind==='poly') polyControls(device,b);
    if (kind==='drums') drumHits(device,b);
    else if (kind==='acid' && (patch==='glide' || patch==='steady')) acidNotes(device,b);
    else {
      if (b%48===0) for (let n=0; n<8; n++) device.noteOn(36+3*n, .65);
      if (b%48===24) for (let n=0; n<8; n++) device.noteOff(36+3*n);
    }
    if (kind === 'poly' && b%7===0) {
      device.param('atk',3+(b%11));
      device.param('dec',300+b%50);
      device.param('rel',600+b%90);
      device.param('fdec',370+b%120);
      device.param('frel',500+b%50);
    }
    samples.fill(0);
    device.render(samples,0,frames);
    if (hash) hash.update(samples);
    active += Math.abs(samples[99]);
  }
  const elapsed = process.cpuUsage(started);
  assert(active>0);
  return +((elapsed.user + elapsed.system)/1000).toFixed(2);
}
// Isolate note dispatch and voice allocation. Render a tail after each burst
// so a change in attack, tuning or voice stealing also fails the PCM check.
function strikes(def, sampleRate, blocks, hash) {
  const device = def.create({ sampleRate, blockFrames:frames, samples:new Map() });
  const samples = new Float32Array(frames*2);
  for (const spec of def.params) device.param(spec.id, spec.default);
  const started = process.cpuUsage();
  let active=0;
  for (let b=0;b<blocks;b++) {
    for (let chord=0;chord<64;chord++) {
      const root=36+(3*chord+b)%12;
      for (let i=0;i<8;i++) device.noteOn(root+3*i, .4+(i%4)*.1);
      if (chord!==63) for (let i=0;i<8;i++) device.noteOff(root+3*i);
    }
    samples.fill(0);
    device.render(samples,0,frames);
    if (hash) hash.update(samples);
    active+=Math.abs(samples[99]);
    device.panic();
  }
  const elapsed=process.cpuUsage(started);
  assert(active>0);
  return +((elapsed.user+elapsed.system)/1000).toFixed(2);
}
function tapePatch(def,device,b) {
  if (patch==='static') {
    // Match the dense song's drum insert and let the phase keep advancing.
    if (!b) for (const [id,value] of Object.entries({wow:0,flutter:0,sat:40,age:22,crush:10})) device.param(id,value);
    return;
  }
  for (const [i,p] of def.params.entries()) device.param(p.id, (b+i*3)%101);
}
function saturateControls(device,b) {
  if (b%48===0) device.param('type', (b/48)%3);
  if (b%21===0) {
    device.param('drive', 2 + b%14);
    device.param('mix', b%101);
    device.param('tone', b%201-100);
  }
}
function effect(def, sampleRate, blocks, hash) {
  const device = def.create({ sampleRate, blockFrames:frames, samples:new Map() });
  const samples = new Float32Array(frames*2);
  const input = Float32Array.from(samples, (_, i) => .7 * Math.sin(i / 5) - .16 * Math.cos(i * .83));
  const ctx = {sampleRate, bpm:112, playing:true, frame:0, input, sidechain:null};
  for (const spec of def.params) device.param(spec.id, spec.default);
  const started = process.cpuUsage();
  let active = 0;
  for (let b=0; b<blocks; b++) {
    if (kind==='fx-reverb' && b%13===0) {
      device.param('pre', 1 + b%249);
      device.param('size', b%101);
    }
    if (kind==='fx-delay' && b%39===0) {
      device.param('time', (b/39)%6);
      device.param('ping', (b/39)%2);
    }
    if (kind==='fx-tape' && b%13===0) tapePatch(def,device,b);
    if (kind==='fx-saturate' && patch!=='static') saturateControls(device,b);
    if (b===137) device.panic();
    samples.fill(0);
    ctx.frame = b*frames;
    device.render(samples,0,frames,ctx);
    if (hash) hash.update(samples);
    active += Math.abs(samples[99]);
  }
  const elapsed = process.cpuUsage(started);
  assert(active>0);
  return +((elapsed.user + elapsed.system)/1000).toFixed(2);
}
const run = kind.startsWith('fx-') ? effect : patch==='strikes' ? strikes : render;
const arms = [await processor(baseline), await processor(feature)];
for (const sampleRate of [44100,48000,96000]) {
  const blocks = 480;
  const digests = arms.map(def=>{
    const hash = createHash('sha256');
    run(def, sampleRate, blocks, hash);
    return hash.digest('hex');
  });
  assert.equal(digests[0],digests[1],kind + ' stereo samples changed');
  const times=[[],[]];
  for (let n=0; n<trials; n++) for (const i of (n%2 ? [1,0] : [0,1])) times[i].push(run(arms[i],sampleRate,blocks));
  console.log(JSON.stringify({kind,patch,sampleRate,blocks,sha:digests[0],baselineCpuMs:times[0],featureCpuMs:times[1]}));
}
