// Compare the FIFO in a baseline checkout to this one before timing steady capture.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEngine } from '../../parity/load-engine.mjs';

const [baseline, feature = '.'] = process.argv.slice(2);
if (!baseline) throw Error('Usage: node tests/bench/sweep/fifo.mjs BASELINE_WORKTREE [FEATURE_WORKTREE]');
const { LiveFifo: a } = await loadEngine(baseline);
const { LiveFifo: b } = await loadEngine(feature);
// Observe the destination-buffer path only in the untimed comparison.
const observed = existsSync(resolve(feature, 'rust/routing/Cargo.toml'))
  ? await loadEngine(feature, { observe: true }) : null;
const Candidate = observed?.LiveFifo ?? b;
const frames = 512, target = 4 * frames, max = 16 * frames;
const input = Float32Array.from({ length:2 * max * 2 }, (_,i) => Math.sin(i / 11));
const output = new Float32Array(2 * frames);
const left = new a(target, max), right = new Candidate(target, max);
let seed = 41;
function random(n) { seed = (1664525 * seed + 1013904223) >>> 0; return seed % n; }
const cases = 1200;
for (let t = 0; t < cases; t++) {
  const offset = random(800);
  const chunk = input.subarray(offset, offset + 2 * random(t % 29 ? 1024 : max*2));
  left.push(chunk); right.push(chunk);
  const original = left.take(t * frames, frames);
  const candidate = right.take(t * frames, frames, output);
  assert.deepEqual(candidate, original);
  assert.equal(candidate, right.take(t * frames, frames));
  assert.deepEqual([right.underflows,right.overflows,right.frames],[left.underflows,left.overflows,left.frames]);
}
const wasmReads = observed?.wasmCalls.get('capture_read');
if (observed) assert.equal(wasmReads, cases, 'Expected one Wasm read per distinct block');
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
const trials = Number(process.env.TRIALS ?? 5);
assert.ok(Number.isSafeInteger(trials) && trials > 0);
for (let trial = 1; trial <= trials; trial++) {
  const order = trial % 2 ? [a,b] : [b,a];
  const rows = order.map(ctor => time(ctor, blocks));
  if (order[0] !== a) rows.reverse();
  assert.equal(rows[0].sum, rows[1].sum);
  console.log(JSON.stringify({trial,blocks,wasmReads,baselineMs:rows[0].elapsed,featureMs:rows[1].elapsed}));
}
