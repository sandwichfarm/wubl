// Compare eight-voice Poly, Keys or a stereo effect. Check every stereo sample first.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const [baseline, feature = '.'] = process.argv.slice(2);
if (!baseline) throw Error('Usage: node tests/bench/sweep/envelope.mjs BASELINE_WORKTREE [FEATURE_WORKTREE]');
const frames = 512;
const patch = process.env.PATCH ?? 'default';
const kind = process.env.DEVICE ?? 'poly';
assert.ok(['poly', 'keys', 'fx-saturate', 'fx-tape', 'fx-reverb', 'fx-delay'].includes(kind));
async function processor(root) {
  const bundle = await build({ entryPoints:[resolve(root,'devices',kind,'src/device.ts')],
    nodePaths:[resolve('packages/sdk/node_modules')],
    bundle:true, write:false, platform:'node', format:'esm', minify:true });
  return (await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))).definition;
}
function render(def, sampleRate, blocks, hash) {
  const device = def.create({ sampleRate, blockFrames:frames, samples:new Map() });
  const samples = new Float32Array(frames*2);
  for (const spec of def.params) device.param(spec.id, spec.default);
  const started = process.cpuUsage();
  let active = 0;
  for (let b=0; b<blocks; b++) {
    if (kind === 'keys' && patch === 'expressive' && b%11===0) {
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
    if (kind === 'poly' && patch === 'expressive' && b%9===0) {
      device.param('wave1', (b/9)%4);
      device.param('wave2', ((b/9)+1)%4);
      device.param('detune', (b%45)+.25);
      device.param('tune2', (b%49)-24);
      device.param('glide', b%117);
      device.param('unison', b%2);
      device.data({action:'expression',note:36,bend:b%16-8,slide:b%3-1,pressure:(b%20)/20});
    }
    if (b%48===0) for (let n=0; n<8; n++) device.noteOn(36+3*n, .65);
    if (b%48===24) for (let n=0; n<8; n++) device.noteOff(36+3*n);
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
    if (kind==='fx-tape' && b%13===0) {
      for (const [i,p] of def.params.entries()) device.param(p.id, (b+i*3)%101);
    }
    if (kind==='fx-saturate' && b%48===0) device.param('type', (b/48)%3);
    if (kind==='fx-saturate' && b%21===0) {
      device.param('drive', 2 + b%14);
      device.param('mix', b%101);
      device.param('tone', b%201-100);
    }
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
  for (let n=0; n<5; n++) for (const i of (n%2 ? [1,0] : [0,1])) times[i].push(run(arms[i],sampleRate,blocks));
  console.log(JSON.stringify({kind,patch,sampleRate,blocks,sha:digests[0],baselineCpuMs:times[0],featureCpuMs:times[1]}));
}
