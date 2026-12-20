import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const frames = 512;
// CPU-only. Each file must be a local build of the bundled saturation kernel.
const names = process.argv.slice(2);
assert(names.length >= 2, 'Pass the baseline and feature fx-saturate.wasm paths');
const variants = names.map(name => new WebAssembly.Instance(new WebAssembly.Module(readFileSync(name))).exports);
function run(kernel, rate, count, hash) {
  assert.equal(kernel.dsp_init(rate), 0);
  const input = new Float32Array(kernel.memory.buffer, kernel.dsp_input_ptr(), frames*2);
  const output = new Float32Array(kernel.memory.buffer, kernel.dsp_output_ptr(), frames*2);
  for (let i=0;i<frames*2;i++) input[i] = Math.sin(i*.132)*.31+Math.sin(i*.19)*.65;
  const start = process.cpuUsage();
  let active=0;
  for(let b=0;b<count;b++) {
    if(b%48===0) assert.equal(kernel.dsp_param(0, b/48%3),0);
    if(b%21===0) {
      assert.equal(kernel.dsp_param(1,2+b%14),0);
      assert.equal(kernel.dsp_param(4,b%101),0);
      assert.equal(kernel.dsp_param(2,b%201-100),0);
    }
    if(b===137) assert.equal(kernel.dsp_panic(),0);
    if (b%50===1) assert.equal(kernel.dsp_checkpoint(0),0);
    if (b%50===2) assert.equal(kernel.dsp_restore(0),0);
    assert.equal(kernel.dsp_render(frames),0);
    if(hash)hash.update(output);
    active+=Math.abs(output[99]);
  }
  assert(active>0);
  const dur=process.cpuUsage(start);
  return +((dur.user+dur.system)/1000).toFixed(2);
}
for (const rate of [44100,48000,96000]){
  const hashes=variants.map(k=>{const h=createHash('sha256');run(k,rate,480,h);return h.digest('hex')});
  assert.equal(new Set(hashes).size,1);
  const cpu=names.map(()=>[]);
  for(let trial=0;trial<5;trial++)for(let v=0;v<variants.length;v++){
    const i=(trial+v)%variants.length;
    cpu[i].push(run(variants[i],rate,480));
  }
  console.log(JSON.stringify({rate,sha:hashes[0],cpu}));
}
