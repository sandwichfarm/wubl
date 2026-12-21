// Compare the FIFO in a baseline checkout to this one before timing steady capture.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

const [baseline, feature = '.'] = process.argv.slice(2);
if (!baseline) throw Error('Usage: node tests/bench/sweep/fifo.mjs BASELINE_WORKTREE [FEATURE_WORKTREE]');
async function engine(root) {
  const bundle = await build({ entryPoints:[resolve(root,'packages/engine/src/sidechain.ts')], write:false, bundle:true, platform:'node', format:'esm' });
  return (await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))).LiveFifo;
}
const a = await engine(baseline), b = await engine(feature);
const frames = 512, target = 4 * frames, max = 16 * frames;
const input = Float32Array.from({ length:2 * max * 2 }, (_,i) => Math.sin(i / 11));
const output = new Float32Array(2 * frames);
const left = new a(target, max), right = new b(target, max);
let seed = 41;
function random(n) { seed = (1664525 * seed + 1013904223) >>> 0; return seed % n; }
for (let t = 0; t < 1200; t++) {
  const offset = random(800);
  const chunk = input.subarray(offset, offset + 2 * random(t % 29 ? 1024 : max*2));
  left.push(chunk); right.push(chunk);
  const original = left.take(t * frames, frames);
  const candidate = right.take(t * frames, frames, output);
  assert.deepEqual(candidate, original);
  assert.equal(candidate, right.take(t * frames, frames));
  assert.deepEqual([right.underflows,right.overflows,right.frames],[left.underflows,left.overflows,left.frames]);
}
function time(Fifo, blocks) {
  const f = new Fifo(target, max);
  const data = input.subarray(0, frames * 2);
  for (let i = 0; i < 3; i++) f.push(data);
  const start = performance.now();
  let sum = 0;
  for (let i = 0; i < blocks; i++) {
    f.push(data);
    sum += f.take(i * frames, frames, output)[i & 1023];
  }
  return { elapsed:performance.now() - start, sum };
}
time(a, 2000); time(b, 2000);
const blocks = 20_000;
for (let trial = 1; trial <= 5; trial++) {
  const order = trial % 2 ? [a,b] : [b,a];
  const rows = order.map(ctor => time(ctor, blocks));
  if (order[0] !== a) rows.reverse();
  assert.equal(rows[0].sum, rows[1].sum);
  console.log(JSON.stringify({trial,blocks,baselineMs:rows[0].elapsed,featureMs:rows[1].elapsed}));
}
